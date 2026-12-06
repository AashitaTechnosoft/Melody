import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:songmate/api/api_client.dart';
import 'package:songmate/api/kv_store.dart';
import 'package:songmate/state/app_store.dart';
import 'package:songmate/state/sing_sync.dart';
import 'package:songmate/ui/screens/profile_screen.dart';
import 'package:songmate/ui/screens/settings_screen.dart';
import 'package:songmate/ui/theme.dart';

Map<String, dynamic> _user({bool guest = true}) => {
  'id': 'u1',
  'email': guest ? null : 'asha@example.com',
  'displayName': guest ? 'Guest' : 'Asha',
  'plan': 'free',
  'songCredits': 2,
  'streakDays': 3,
  'isGuest': guest,
};

Map<String, dynamic> _billing({required bool enabled}) => {
  'plan': 'free',
  'enabled': enabled,
  'songCredits': 2,
  'unlimited': !enabled,
  'songCost': enabled ? 1 : 0,
  'canCreateSong': true,
  'dailyFreeCredits': 3,
  'creditsResetAt': '2026-12-02T00:00:00.000Z',
};

Future<AppStore> _store({bool guest = true, bool billing = false}) async {
  final store = AppStore(
    api: ApiClient(
      baseUrl: 'http://api.test',
      httpClient: MockClient((req) async {
        if (req.url.path == '/api/me') {
          return http.Response(
            jsonEncode({'user': _user(guest: guest), 'voiceProfile': null, 'billing': _billing(enabled: billing)}),
            200,
          );
        }
        return http.Response(jsonEncode([]), 200);
      }),
    ),
    storage: MemoryKeyValueStore(),
  );
  await store.loadMe();
  return store;
}

Future<void> _pump(WidgetTester tester, AppStore store, Widget child) async {
  tester.view.physicalSize = const Size(1170, 2532);
  tester.view.devicePixelRatio = 3;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(
    AppScope(
      store: store,
      child: MaterialApp(theme: buildTheme(Brightness.light), home: child),
    ),
  );
  await tester.pump();
}

void main() {
  setUpAll(() => useGoogleFonts = false);

  group('SettingsScreen', () {
    testWidgets('a guest is offered an account; no plan while billing is off', (tester) async {
      await _pump(tester, await _store(), const SettingsScreen());
      expect(find.text('Account'), findsOneWidget);
      expect(find.text('Create account'), findsOneWidget);
      expect(find.text('Sign in'), findsOneWidget);
      expect(find.text('Sign out'), findsNothing);
      expect(find.text('Plan'), findsNothing);
      expect(find.text('Appearance'), findsOneWidget);
    });

    testWidgets('signed in: name, email and sign out', (tester) async {
      await _pump(tester, await _store(guest: false), const SettingsScreen());
      expect(find.text('Asha'), findsOneWidget);
      expect(find.text('asha@example.com'), findsOneWidget);
      expect(find.text('Sign out'), findsOneWidget);
      expect(find.text('Create account'), findsNothing);
    });

    testWidgets('the plan shows only while billing is on', (tester) async {
      await _pump(tester, await _store(billing: true), const SettingsScreen());
      expect(find.text('Plan'), findsOneWidget);
      expect(find.text('Free plan'), findsOneWidget);
      expect(find.text('Upgrade to Pro (coming soon)'), findsOneWidget);
    });

    testWidgets('appearance switches the theme', (tester) async {
      final store = await _store();
      await _pump(tester, store, const SettingsScreen());
      await tester.tap(find.text('Dark'));
      await tester.pump();
      expect(store.themeMode, AppThemeMode.dark);
      await tester.tap(find.text('System'));
      await tester.pump();
      expect(store.themeMode, AppThemeMode.system);
    });

    testWidgets('privacy, server and reminders live here', (tester) async {
      await _pump(tester, await _store(), const SettingsScreen());
      for (final label in ['Your voice data', 'Clear this phone', 'Headphones reminder', 'Daily practice reminder']) {
        await tester.scrollUntilVisible(find.text(label), 200);
        expect(find.text(label), findsOneWidget, reason: label);
      }
      await tester.scrollUntilVisible(find.text('Server'), 200);
      expect(find.text('http://api.test'), findsOneWidget);
    });

    testWidgets('the headphones delay is set once for the phone, with a Bluetooth preset', (tester) async {
      final kv = MemoryKeyValueStore();
      SingSync.defaultStorage = kv;
      addTearDown(() => SingSync.defaultStorage = PrefsKeyValueStore());
      await _pump(tester, await _store(), const SettingsScreen());
      await tester.scrollUntilVisible(find.text('Headphones delay'), 200);
      expect(find.text('None'), findsOneWidget);
      await tester.tap(find.text('Headphones delay'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Bluetooth ~200 ms'));
      await tester.pumpAndSettle();
      expect(kv.values[SingSync.headphonesKey], '200');
      expect(find.text('200 ms'), findsNWidgets(2)); // in the sheet and on the row
    });

    testWidgets('clearing this phone asks first, then says so', (tester) async {
      final store = await _store();
      await _pump(tester, store, const SettingsScreen());
      final signedIn = store.user;
      expect(signedIn, isNotNull);
      await tester.ensureVisible(find.text('Clear this phone'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Clear this phone'));
      await tester.pumpAndSettle();
      expect(find.text('Clear this phone?'), findsOneWidget);
      await tester.tap(find.text('Clear'));
      await tester.pumpAndSettle();
      expect(find.text('This phone was cleared.'), findsOneWidget);
      expect(store.user?.id, signedIn!.id, reason: 'stays signed in');
    });

    test('clearLocalData keeps the user while it reloads', () async {
      final store = await _store(guest: false);
      final before = store.user;
      final done = store.clearLocalData();
      expect(store.user, same(before));
      await done;
      expect(store.user?.id, before!.id);
    });
  });

  group('ProfileScreen', () {
    testWidgets('app settings moved out; the gear opens Settings', (tester) async {
      await _pump(tester, await _store(), const Scaffold(body: ProfileScreen()));
      expect(find.text('Guest singer'), findsOneWidget);
      expect(find.text("You're using Melody as a guest"), findsOneWidget);
      // Relocated to Settings.
      for (final gone in ['Server', 'Sign out', 'Appearance', 'Headphones reminder', 'Plan']) {
        expect(find.text(gone), findsNothing, reason: gone);
      }
      await tester.tap(find.byTooltip('Settings'));
      await tester.pumpAndSettle();
      expect(find.byType(SettingsScreen), findsOneWidget);
    });

    testWidgets('lists the coach and Settings entries', (tester) async {
      await _pump(tester, await _store(guest: false), const Scaffold(body: ProfileScreen()));
      expect(find.text('Asha'), findsOneWidget);
      await tester.scrollUntilVisible(find.text('Daily practice'), 200);
      expect(find.text('Daily practice'), findsOneWidget);
      expect(find.text('Account and appearance'), findsOneWidget);
    });
  });
}
