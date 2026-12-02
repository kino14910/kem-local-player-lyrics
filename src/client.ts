import type { Context } from '@deepseek-ai/cordis';
import type { ClientServices, SettingBinding, TrayItem } from '@kem/client-api';
import type { FooterAction, FooterActionsApi, LibrarySourceApi } from '@kem/plugin-api';
import LyricsIcon from './LyricsIcon.svelte';
import LyricsIconActive from './LyricsIconActive.svelte';
import { activateLyricsPlugin, registerLocalProviders, type LyricsPluginHost } from './plugin.ts';
import { openDesktopCaption } from './desktop-caption.ts';
import { createDesktopLyricsApi } from './desktop-lyrics.ts';
import {
  CAPTION_SETTING_KEY,
  LAYOUT_SETTING_KEY,
  LINE_MODE_SETTING_KEY,
  layoutSettingValue,
  lineModeSettingValue,
  readLyricsSettings,
} from './settings.ts';

interface OptionalServices {
  footerActions: FooterActionsApi;
  librarySource: LibrarySourceApi;
}

interface ClientContext extends LyricsPluginHost, Pick<ClientServices,
  'tray' | 'settingBindings' | 'runtimeSnapshot' | 'desktop'
> {
  inject<K extends keyof OptionalServices>(
    services: K[],
    apply: (scope: Pick<OptionalServices, K> & Pick<Context, 'effect'>) => void,
  ): unknown;
}

export default {
  inject: ['player', 'lyrics', 'tray', 'settingBindings', 'runtimeSnapshot', 'desktop'],

  apply(ctx: ClientContext) {
    const initial = readLyricsSettings(ctx.runtimeSnapshot.get());
    const caption = openDesktopCaption(ctx.desktop);
    ctx.effect(() => caption.close);
    const controller = activateLyricsPlugin(ctx, { caption: (content) => caption.set(content) });
    controller.updateSettings(initial);
    const desktopLyrics = createDesktopLyricsApi({
      controller,
      caption,
      initialEnabled: initial.desktopCaption,
      persist: (value) => ctx.desktop.setSetting(CAPTION_SETTING_KEY, value),
    });
    ctx.effect(() => desktopLyrics.dispose);
    ctx.effect(() => caption.onAction((action) => {
      if (action.type === 'close') {
        void desktopLyrics.setEnabled(false).catch((error) => {
          console.warn('无法关闭桌面歌词', error);
        });
        return;
      }
      const current = controller.getState().settings;
      if (action.type === 'line-mode') {
        const lineMode = action.dual ? 'dual' : 'single';
        if (current.lineMode === lineMode) return;
        // The overlay reflects the choice immediately; the snapshot confirms it
        // after the Host persists the same value.
        controller.updateSettings({ ...current, lineMode });
        void ctx.desktop
          .setSetting(LINE_MODE_SETTING_KEY, lineModeSettingValue(lineMode))
          .catch((error) => {
            console.warn('无法保存歌词行数设置', error);
            const latest = controller.getState().settings;
            if (latest.lineMode === lineMode)
              controller.updateSettings({ ...latest, lineMode: current.lineMode });
          });
        return;
      }
      if (current.captionLayout === action.layout) return;
      controller.updateSettings({ ...current, captionLayout: action.layout });
      void ctx.desktop
        .setSetting(LAYOUT_SETTING_KEY, layoutSettingValue(action.layout))
        .catch((error) => {
          console.warn('无法保存歌词布局设置', error);
          const latest = controller.getState().settings;
          if (latest.captionLayout === action.layout)
            controller.updateSettings({
              ...latest,
              captionLayout: current.captionLayout,
            });
        });
    }));
    ctx.effect(() => ctx.runtimeSnapshot.subscribe((snapshot) => {
      controller.updateSettings(readLyricsSettings(snapshot));
    }));

    const trayItem: TrayItem = {
      id: 'local-lyrics.desktop',
      label: '桌面歌词',
      type: 'checkbox',
      checked: desktopLyrics.getEnabled(),
      enabled: desktopLyrics.isAvailable(),
      visible: desktopLyrics.isAvailable(),
      order: 0,
      onSelect: () => desktopLyrics.toggle(),
    };
    ctx.tray.registerItem(trayItem);
    ctx.effect(() => desktopLyrics.onStateChange((state) => {
      ctx.tray.updateItem(trayItem.id, {
        checked: state.enabled,
        enabled: state.available,
        visible: state.available,
      });
    }));

    const binding: SettingBinding = {
      key: CAPTION_SETTING_KEY,
      get: () => desktopLyrics.getEnabled(),
      set: (value) => {
        if (typeof value !== 'boolean') throw new Error('桌面歌词设置必须是布尔值');
        return desktopLyrics.setEnabled(value);
      },
      subscribe: (listener) => desktopLyrics.onStateChange((state) => listener(state.enabled)),
      available: () => desktopLyrics.isAvailable(),
    };
    ctx.settingBindings.bind(binding);

    ctx.inject(['librarySource'], (scope) => {
      // Failed optional registration should leave the core client active and
      // allow a replacement service to try again on the same child Fiber.
      try {
        registerLocalProviders(scope, ctx.lyrics, controller);
      } catch (error) {
        console.warn('无法注册本地歌词 Provider', error);
      }
    });

    ctx.inject(['footerActions'], (scope) => {
      const { footerActions } = scope;
      const project = (state: ReturnType<typeof desktopLyrics.getState>) => ({
        label: state.enabled ? '隐藏桌面歌词' : '显示桌面歌词',
        pressed: state.enabled,
        visible: state.available,
        icon: state.enabled ? LyricsIconActive : LyricsIcon,
      });
      const action: FooterAction = {
        id: 'local-lyrics.desktop',
        order: 0,
        onClick: () => desktopLyrics.toggle(),
        ...project(desktopLyrics.getState()),
      };
      try {
        footerActions.register(action, { scope });
        scope.effect(() => desktopLyrics.onStateChange((state) => {
          footerActions.update(action.id, project(state));
        }));
      } catch (error) {
        console.warn('无法注册桌面歌词底栏入口', error);
      }
    });
  },
};
