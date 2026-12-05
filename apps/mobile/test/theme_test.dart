import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:songmate/api/api_client.dart';
import 'package:songmate/api/kv_store.dart';
import 'package:songmate/state/app_store.dart';
import 'package:songmate/ui/theme.dart';

void main() {
  setUpAll(() => useGoogleFonts = false);

  group('theme mode', () {
    test('parse defaults to dark', () {
      expect(AppThemeMode.parse(null), AppThemeMode.dark);
      expect(AppThemeMode.parse('nonsense'), AppThemeMode.dark);
      expect(AppThemeMode.parse('light'), AppThemeMode.light);
      expect(AppThemeMode.parse('system'), AppThemeMode.system);
    });

    test('setThemeMode persists and survives a restart', () async {
      final storage = MemoryKeyValueStore();
      AppStore make() => AppStore(
        api: ApiClient(baseUrl: 'http://api.test', httpClient: MockClient((_) async => http.Response('null', 401))),
        storage: storage,
      );
      final store = make();
      expect(store.themeMode, AppThemeMode.dark);
      store.setThemeMode(AppThemeMode.light);
      expect(store.themeMode, AppThemeMode.light);
      expect(await storage.get(AppStore.themeModeKey), 'light');
      final restarted = make();
      await restarted.init();
      expect(restarted.themeMode, AppThemeMode.light);
    });
  });

  group('palette', () {
    test('light, clean tokens with one accent', () {
      expect(UiPalette.light.bg, const Color(0xFFFFFFFF));
      expect(UiPalette.light.card, const Color(0xFFF4F4F6));
      expect(UiPalette.light.accent, const Color(0xFFE8344A));
      expect(UiPalette.light.isDark, isFalse);
      expect(UiPalette.dark.bg, const Color(0xFF000000));
      expect(UiPalette.dark.accent, const Color(0xFFFF4D5E));
      expect(UiPalette.dark.isDark, isTrue);
      expect(UiPalette.of(Brightness.dark), UiPalette.dark);
    });

    test('soft card shadow is subtle in light', () {
      final light = UiPalette.light.softShadow.single;
      expect(light.color.a, lessThan(0.1));
      expect(UiPalette.light.fill, UiPalette.light.card);
      expect(UiPalette.light.thumb, UiPalette.light.bg);
    });

    test('buildTheme carries the palette as an extension', () {
      final light = buildTheme(Brightness.light);
      final dark = buildTheme(Brightness.dark);
      expect(light.brightness, Brightness.light);
      expect(light.extension<AppPalette>(), UiPalette.light);
      expect(dark.extension<AppPalette>(), UiPalette.dark);
      expect(light.scaffoldBackgroundColor, UiPalette.light.bg);
      expect(dark.scaffoldBackgroundColor, UiPalette.dark.bg);
    });

    testWidgets('ForceDarkTheme pins a subtree to dark', (tester) async {
      late AppPalette outer, inner;
      await tester.pumpWidget(
        MaterialApp(
          theme: buildTheme(Brightness.light),
          home: Builder(
            builder: (context) {
              outer = context.colors;
              return ForceDarkTheme(
                child: Builder(
                  builder: (context) {
                    inner = context.colors;
                    return const SizedBox();
                  },
                ),
              );
            },
          ),
        ),
      );
      expect(outer.isDark, isFalse);
      expect(inner.isDark, isTrue);
    });
  });
}
