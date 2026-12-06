import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:songmate/api/api_client.dart';
import 'package:songmate/api/kv_store.dart';
import 'package:songmate/state/app_store.dart';
import 'package:songmate/ui/screens/auth_screen.dart';
import 'package:songmate/ui/theme.dart';

Map<String, dynamic> _user(String id, {bool guest = false}) => {
  'id': id,
  'email': guest ? null : 'asha@example.com',
  'displayName': guest ? 'Guest' : 'Asha',
  'plan': 'free',
  'songCredits': 3,
  'streakDays': 0,
  'isGuest': guest,
};

http.Response _json(Object body, [int status = 200]) =>
    http.Response(jsonEncode(body), status, headers: {'content-type': 'application/json'});

http.Response _error(String code, int status, String message) => _json({
  'error': {'code': code, 'message': message},
}, status);

/// A server with email codes (unless [emailCode] is false); the code is 123456.
/// [created]: whether verifying makes a new account or signs in to one.
class _Server {
  _Server({this.emailCode = true, this.created = true, this.methods = true});

  final bool emailCode;
  final bool created;
  final bool methods;
  final calls = <String>[];
  final bodies = <String, Map<String, dynamic>>{};
  final storage = MemoryKeyValueStore();

  late final api = ApiClient(
    baseUrl: 'http://api.test',
    storage: storage,
    deviceGuest: true,
    httpClient: MockClient((req) async {
      final auth = req.headers['Authorization']?.replaceFirst('Bearer ', '') ?? '-';
      final key = '${req.method} ${req.url.path}';
      calls.add('$key $auth');
      if (req.body.isNotEmpty) bodies[key] = jsonDecode(req.body) as Map<String, dynamic>;
      switch (key) {
        case 'GET /api/auth/methods':
          if (!methods) return _error('not_found', 404, 'No route');
          return _json({'password': true, 'google': null, 'emailCode': emailCode, 'passkey': false});
        case 'POST /api/auth/guest':
          return _json({'token': 'g1', 'user': _user('guest-1', guest: true)}, 201);
        case 'POST /api/auth/email/start':
          return _json({'sentTo': (bodies[key]!['email'] as String).toLowerCase(), 'expiresInMinutes': 10});
        case 'POST /api/auth/email/verify':
          if (bodies[key]!['code'] != '123456') {
            return _error('code_invalid', 401, 'That code is wrong or has expired. Check the email, or send a new code.');
          }
          return _json({'token': 'acct', 'user': _user('acct'), 'created': created}, created ? 201 : 200);
        case 'POST /api/auth/login':
          return _json({'token': 'acct', 'user': _user('acct'), 'created': false});
        case 'GET /api/ideas':
          return _json([]);
        default:
          return _error('not_found', 404, 'Not found');
      }
    }),
  );

  late final store = AppStore(api: api, storage: MemoryKeyValueStore());
}

Future<void> _pump(WidgetTester tester, _Server server, {bool signUp = false}) async {
  tester.view.physicalSize = const Size(1000, 2400);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  await server.api.init();
  await server.api.health().catchError((_) => false); // this device's guest, g1
  await tester.pumpWidget(
    AppScope(
      store: server.store,
      child: MaterialApp(
        theme: buildTheme(Brightness.light),
        // Opened from another page, as in the app: signing in goes back to it.
        home: Builder(
          builder: (context) => Scaffold(
            body: TextButton(
              onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => AuthScreen(signUp: signUp))),
              child: const Text('Open'),
            ),
          ),
        ),
      ),
    ),
  );
  await tester.tap(find.text('Open'));
  await tester.pumpAndSettle();
}

Future<void> _enterEmail(WidgetTester tester, [String email = 'Asha@Example.com']) async {
  await tester.enterText(find.byKey(const ValueKey('auth-email')), email);
  await tester.tap(find.text('Continue'));
  await tester.pumpAndSettle();
}

/// Lets the hello snack bar time out.
Future<void> _snackBarGone(WidgetTester tester) async {
  await tester.pump(const Duration(seconds: 5));
  await tester.pumpAndSettle();
}

void main() {
  setUpAll(() => useGoogleFonts = false);

  testWidgets('a new email: email, then the code, makes the account from the guest', (tester) async {
    final server = _Server(created: true);
    await _pump(tester, server);

    expect(find.text('Welcome to Melody'), findsOneWidget);
    expect(find.text('Password'), findsNothing, reason: 'no password on the simple flow');
    expect(find.text('Create account'), findsNothing, reason: 'no sign in / create account choice');

    await _enterEmail(tester);
    expect(server.calls, contains('POST /api/auth/email/start -'));
    expect(server.bodies['POST /api/auth/email/start'], {'email': 'Asha@Example.com'});
    expect(find.text('Check your email'), findsOneWidget);
    expect(find.textContaining('asha@example.com', findRichText: true), findsOneWidget);

    final code = tester.widget<TextField>(find.byKey(const ValueKey('auth-code')));
    expect(code.keyboardType, TextInputType.number);
    expect(code.autofillHints, contains(AutofillHints.oneTimeCode));

    // Six digits send it, no button needed.
    await tester.enterText(find.byKey(const ValueKey('auth-code')), '123456');
    await tester.pumpAndSettle();

    expect(server.calls, contains('POST /api/auth/email/verify g1'), reason: 'sent as the device guest');
    expect(server.bodies['POST /api/auth/email/verify'], {'email': 'asha@example.com', 'code': '123456'});
    expect(server.api.hasToken, isTrue);
    expect(server.api.token, 'acct');
    expect(server.api.guestToken, isNull, reason: 'the guest became the account');
    expect(server.storage.values[ApiClient.guestTokenKey], isNull);
    expect(server.store.signedIn, isTrue);
    expect(find.text('Welcome to Melody, Asha!'), findsOneWidget);
    expect(find.byType(AuthScreen), findsNothing, reason: 'back where it was opened');
    await _snackBarGone(tester);
  });

  testWidgets('a known email signs in and keeps the guest for the next sign-out', (tester) async {
    final server = _Server(created: false);
    await _pump(tester, server);
    await _enterEmail(tester);
    await tester.enterText(find.byKey(const ValueKey('auth-code')), '123456');
    await tester.pumpAndSettle();

    expect(server.api.token, 'acct');
    expect(server.api.guestToken, 'g1');
    expect(server.storage.values[ApiClient.guestTokenKey], 'g1');
    expect(find.text('Signed in as asha@example.com'), findsOneWidget);

    await server.api.logout();
    expect(server.api.token, 'g1');
    await _snackBarGone(tester);
  });

  testWidgets('a wrong code shows the server message and keeps the guest', (tester) async {
    final server = _Server();
    await _pump(tester, server);
    await _enterEmail(tester);
    await tester.enterText(find.byKey(const ValueKey('auth-code')), '000000');
    await tester.pumpAndSettle();

    expect(find.text('That code is wrong or has expired. Check the email, or send a new code.'), findsOneWidget);
    expect(find.text('Check your email'), findsOneWidget);
    expect(server.api.hasToken, isFalse);
    expect(server.api.guestToken, 'g1', reason: 'a wrong code is not an expired session');
    expect(server.store.signedIn, isFalse);
  });

  testWidgets('a new code only after 30 s; change email goes back', (tester) async {
    final server = _Server();
    await _pump(tester, server);
    await _enterEmail(tester);

    final resend = find.widgetWithText(TextButton, 'Send a new code (30s)');
    expect(resend, findsOneWidget);
    expect(tester.widget<TextButton>(resend).onPressed, isNull);

    await tester.pump(const Duration(seconds: 30));
    final ready = find.widgetWithText(TextButton, 'Send a new code');
    expect(tester.widget<TextButton>(ready).onPressed, isNotNull);
    await tester.tap(ready);
    await tester.pumpAndSettle();
    expect(server.calls.where((c) => c.startsWith('POST /api/auth/email/start')), hasLength(2));
    expect(find.text('We sent a new code.'), findsOneWidget);

    await tester.tap(find.text('Change email'));
    await tester.pumpAndSettle();
    expect(find.text('Welcome to Melody'), findsOneWidget);
    expect(find.byKey(const ValueKey('auth-email')), findsOneWidget);
  });

  testWidgets('"Use email and password" shows the password form', (tester) async {
    final server = _Server();
    await _pump(tester, server);
    await tester.tap(find.text('Use email and password'));
    await tester.pumpAndSettle();

    expect(find.text('Password'), findsOneWidget);
    expect(find.text('Create account'), findsOneWidget);
    await tester.enterText(find.byKey(const ValueKey('auth-email')), 'asha@example.com');
    await tester.enterText(find.byKey(const ValueKey('auth-password')), 'secret123');
    await tester.tap(find.text('Sign in').last);
    await tester.pumpAndSettle();
    expect(server.calls, contains('POST /api/auth/login g1'));
    expect(server.api.token, 'acct');
    expect(server.api.guestToken, 'g1');
    await _snackBarGone(tester);
  });

  testWidgets('without email codes it is the password form, as before', (tester) async {
    final server = _Server(emailCode: false);
    await _pump(tester, server, signUp: true);
    expect(find.text('Create your account'), findsOneWidget);
    expect(find.text('Password'), findsOneWidget);
    expect(find.text('Use a code instead'), findsNothing);
    expect(find.text('Use email and password'), findsNothing);
  });

  testWidgets('a server that can’t say shows the password form', (tester) async {
    final server = _Server(methods: false);
    await _pump(tester, server);
    expect(find.text('Welcome back'), findsOneWidget);
    expect(find.text('Password'), findsOneWidget);
  });
}
