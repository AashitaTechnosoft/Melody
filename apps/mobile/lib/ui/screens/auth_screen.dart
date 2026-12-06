import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../state/app_store.dart';
import '../theme.dart';
import '../widgets/common.dart';
import '../widgets/theme_toggle.dart';

/// Sign in or sign up. Where the server emails codes, one flow does both: an email, then the
/// code sent to it (a new email makes the account, from this device's guest so it keeps what it
/// made). Email + password stays one tap away, and is all there is on servers without codes.
/// Guests can use the app without any of it.
class AuthScreen extends StatefulWidget {
  const AuthScreen({super.key, this.signUp = false});

  /// Start the email + password form on "Create account" instead of "Sign in".
  final bool signUp;

  @override
  State<AuthScreen> createState() => _AuthScreenState();
}

enum _Step { loading, email, code, password }

/// Wait before "Send a new code" works again.
const _resendWait = 30;

final _emailPattern = RegExp(r'^[^@\s]+@[^@\s]+\.[^@\s]+$');

String? _checkEmail(String? v) {
  final t = (v ?? '').trim();
  if (t.isEmpty) return 'Enter your email.';
  if (!_emailPattern.hasMatch(t)) return 'Enter a valid email address.';
  return null;
}

class _AuthScreenState extends State<AuthScreen> {
  _Step _step = _Step.loading;

  /// The server emails sign-in codes.
  bool _emailCode = false;
  late bool _signUp = widget.signUp;
  final _form = GlobalKey<FormState>();
  final _name = TextEditingController();
  final _email = TextEditingController();
  final _password = TextEditingController();
  final _code = TextEditingController();
  bool _busy = false;
  bool _showPassword = false;
  String? _error;

  /// Where the code went, and for how long it works.
  String _sentTo = '';
  int _minutes = 10;

  /// Seconds until "Send a new code" works again.
  int _resendIn = 0;
  Timer? _tick;

  @override
  void initState() {
    super.initState();
    _loadMethods();
  }

  @override
  void dispose() {
    _tick?.cancel();
    _name.dispose();
    _email.dispose();
    _password.dispose();
    _code.dispose();
    super.dispose();
  }

  /// Email codes when the server has them; the password form otherwise (or when it can't say).
  Future<void> _loadMethods() async {
    var emailCode = false;
    try {
      emailCode = (await AppScope.read(context).api.authMethods()).emailCode;
    } on ApiException {
      // An older server, or offline: the password form.
    }
    if (!mounted) return;
    setState(() {
      _emailCode = emailCode;
      _step = emailCode ? _Step.email : _Step.password;
    });
  }

  void _go(_Step step) {
    if (_busy) return;
    _tick?.cancel();
    setState(() {
      _step = step;
      _error = null;
      _resendIn = 0;
    });
  }

  void _fail(ApiException e) {
    if (!mounted) return;
    HapticFeedback.heavyImpact();
    setState(() {
      _busy = false;
      _error = errorText(e);
    });
  }

  /// Back to where the screen was opened, with a hello.
  void _done(AppStore store, {required bool created}) {
    HapticFeedback.mediumImpact();
    Navigator.of(context).popUntil((r) => r.isFirst);
    ScaffoldMessenger.maybeOf(context)?.showSnackBar(
      SnackBar(
        content: Text(created ? 'Welcome to Melody, ${store.userName}!' : 'Signed in as ${store.email ?? store.userName}'),
      ),
    );
  }

  // ---------------------------------------------------------------- email code

  Future<void> _sendCode({bool again = false}) async {
    FocusScope.of(context).unfocus();
    setState(() => _error = null);
    if (!again && !(_form.currentState?.validate() ?? false)) return;
    setState(() => _busy = true);
    final store = AppScope.read(context);
    try {
      final sent = await store.api.startEmailCode(again ? _sentTo : _email.text.trim());
      if (!mounted) return;
      _code.clear();
      setState(() {
        _busy = false;
        _sentTo = sent.sentTo;
        _minutes = sent.expiresInMinutes;
        _step = _Step.code;
      });
      _startResendWait();
      if (again) ScaffoldMessenger.maybeOf(context)?.showSnackBar(const SnackBar(content: Text('We sent a new code.')));
    } on ApiException catch (e) {
      _fail(e);
    }
  }

  void _startResendWait() {
    _tick?.cancel();
    setState(() => _resendIn = _resendWait);
    _tick = Timer.periodic(const Duration(seconds: 1), (t) {
      if (mounted) setState(() => _resendIn--);
      if (!mounted || _resendIn <= 0) t.cancel();
    });
  }

  Future<void> _verify() async {
    if (_busy) return;
    final code = _code.text.trim();
    if (code.length != 6) {
      setState(() => _error = 'Enter the 6-digit code from the email.');
      return;
    }
    FocusScope.of(context).unfocus();
    setState(() {
      _busy = true;
      _error = null;
    });
    final store = AppScope.read(context);
    try {
      final r = await store.signInWithEmailCode(email: _sentTo, code: code);
      if (!mounted) return;
      _done(store, created: r.created);
    } on ApiException catch (e) {
      _code.clear();
      _fail(e);
    }
  }

  // ---------------------------------------------------------------- password

  Future<void> _submitPassword() async {
    FocusScope.of(context).unfocus();
    setState(() => _error = null);
    if (!(_form.currentState?.validate() ?? false)) return;
    setState(() => _busy = true);
    final store = AppScope.read(context);
    try {
      if (_signUp) {
        await store.signUp(
          email: _email.text.trim(),
          password: _password.text,
          displayName: _name.text.trim().isEmpty ? null : _name.text.trim(),
        );
      } else {
        await store.signIn(email: _email.text.trim(), password: _password.text);
      }
      if (!mounted) return;
      _done(store, created: _signUp);
    } on ApiException catch (e) {
      _fail(e);
    }
  }

  void _setMode(bool signUp) {
    if (_busy || signUp == _signUp) return;
    setState(() {
      _signUp = signUp;
      _error = null;
    });
  }

  // ---------------------------------------------------------------- build

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return Scaffold(
      backgroundColor: c.bg,
      appBar: AppBar(
        title: const AppLogo(byline: true),
        centerTitle: false,
        actions: const [
          ThemeModeToggle(),
          SizedBox(width: AppSpacing.sm),
        ],
      ),
      body: SafeArea(
        top: false,
        child: Form(
          key: _form,
          child: ListView(
            padding: const EdgeInsets.fromLTRB(AppSpacing.lg, AppSpacing.sm, AppSpacing.lg, AppSpacing.xl),
            children: [
              ...switch (_step) {
                _Step.loading => _loading(),
                _Step.email => _emailStep(),
                _Step.code => _codeStep(),
                _Step.password => _passwordStep(),
              },
              const SizedBox(height: AppSpacing.xxl),
              Container(
                padding: const EdgeInsets.only(top: AppSpacing.lg),
                decoration: BoxDecoration(
                  border: Border(top: BorderSide(color: c.separator, width: 0.5)),
                ),
                child: Text(
                  'No account needed to try it. You can keep using Melody as a guest.',
                  style: context.text.bodySmall?.copyWith(color: c.textMuted, height: 1.5),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _heading(String title, Widget subtitle) => Padding(
    padding: const EdgeInsets.only(bottom: AppSpacing.xl),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(title, style: context.text.headlineMedium),
        const SizedBox(height: 6),
        DefaultTextStyle.merge(style: context.text.bodyMedium?.copyWith(color: context.colors.textMuted), child: subtitle),
      ],
    ),
  );

  List<Widget> _errorNotice() => [
    if (_error != null) ...[
      const SizedBox(height: AppSpacing.lg),
      Notice(tone: NoticeTone.error, child: Text(_error!)),
    ],
  ];

  Widget _link(String label, VoidCallback? onPressed) => Center(
    child: TextButton(onPressed: onPressed, child: Text(label)),
  );

  List<Widget> _loading() => [
    _heading('Welcome to Melody', const Text('Keep your songs, takes and voice profile on any device.')),
    const Padding(
      padding: EdgeInsets.symmetric(vertical: AppSpacing.xl),
      child: Center(child: SizedBox.square(dimension: 24, child: CircularProgressIndicator(strokeWidth: 2.5))),
    ),
  ];

  List<Widget> _emailStep() => [
    _heading(
      'Welcome to Melody',
      const Text("Enter your email and we'll send you a code. New here? That makes your account."),
    ),
    const _FieldLabel('Email'),
    TextFormField(
      key: const ValueKey('auth-email'),
      controller: _email,
      enabled: !_busy,
      keyboardType: TextInputType.emailAddress,
      textInputAction: TextInputAction.go,
      autocorrect: false,
      autofillHints: const [AutofillHints.email],
      decoration: const InputDecoration(hintText: 'you@example.com'),
      validator: _checkEmail,
      onFieldSubmitted: (_) => _sendCode(),
    ),
    ..._errorNotice(),
    const SizedBox(height: AppSpacing.xl),
    PrimaryButton(label: 'Continue', busy: _busy, onPressed: _busy ? null : _sendCode),
    const SizedBox(height: AppSpacing.md),
    _link('Use email and password', _busy ? null : () => _go(_Step.password)),
  ];

  List<Widget> _codeStep() {
    final c = context.colors;
    return [
      _heading(
        'Check your email',
        Text.rich(
          TextSpan(
            text: 'Enter the code we sent to ',
            children: [
              TextSpan(text: _sentTo, style: TextStyle(color: c.text, fontWeight: FontWeight.w600)),
              TextSpan(text: '. It works for $_minutes minutes.'),
            ],
          ),
        ),
      ),
      const _FieldLabel('6-digit code'),
      TextField(
        key: const ValueKey('auth-code'),
        controller: _code,
        enabled: !_busy,
        autofocus: true,
        keyboardType: TextInputType.number,
        textInputAction: TextInputAction.done,
        autofillHints: const [AutofillHints.oneTimeCode],
        inputFormatters: [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(6)],
        textAlign: TextAlign.center,
        style: context.text.headlineSmall?.copyWith(letterSpacing: 8, fontFeatures: const [FontFeature.tabularFigures()]),
        decoration: const InputDecoration(hintText: '······'),
        onChanged: (v) {
          setState(() {}); // the Continue button
          if (v.length == 6) _verify();
        },
        onSubmitted: (_) => _verify(),
      ),
      ..._errorNotice(),
      const SizedBox(height: AppSpacing.xl),
      PrimaryButton(
        label: 'Continue',
        busy: _busy,
        onPressed: _busy || _code.text.length != 6 ? null : _verify,
      ),
      const SizedBox(height: AppSpacing.md),
      Row(
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          TextButton(onPressed: _busy ? null : () => _go(_Step.email), child: const Text('Change email')),
          const SizedBox(width: AppSpacing.sm),
          TextButton(
            onPressed: _busy || _resendIn > 0 ? null : () => _sendCode(again: true),
            child: Text(_resendIn > 0 ? 'Send a new code (${_resendIn}s)' : 'Send a new code'),
          ),
        ],
      ),
    ];
  }

  List<Widget> _passwordStep() {
    final c = context.colors;
    return [
      _heading(
        _signUp ? 'Create your account' : 'Welcome back',
        Text(_signUp ? 'Keep your songs, takes and voice profile on any device.' : 'Sign in to pick up your songs and coach plan.'),
      ),
      SegmentedControl<bool>(
        segments: const [Segment(false, 'Sign in'), Segment(true, 'Create account')],
        selected: _signUp,
        onChanged: _busy ? null : _setMode,
      ),
      const SizedBox(height: AppSpacing.xl),
      if (_signUp) ...[
        const _FieldLabel('Your name', optional: true),
        TextFormField(
          controller: _name,
          enabled: !_busy,
          textCapitalization: TextCapitalization.words,
          textInputAction: TextInputAction.next,
          autofillHints: const [AutofillHints.name],
          validator: (v) => (v ?? '').trim().length > 60 ? 'Keep it under 60 characters.' : null,
        ),
        const SizedBox(height: AppSpacing.lg),
      ],
      const _FieldLabel('Email'),
      TextFormField(
        key: const ValueKey('auth-email'),
        controller: _email,
        enabled: !_busy,
        keyboardType: TextInputType.emailAddress,
        textInputAction: TextInputAction.next,
        autocorrect: false,
        autofillHints: const [AutofillHints.email],
        decoration: const InputDecoration(hintText: 'you@example.com'),
        validator: _checkEmail,
      ),
      const SizedBox(height: AppSpacing.lg),
      const _FieldLabel('Password'),
      TextFormField(
        key: const ValueKey('auth-password'),
        controller: _password,
        enabled: !_busy,
        obscureText: !_showPassword,
        textInputAction: TextInputAction.done,
        autofillHints: [_signUp ? AutofillHints.newPassword : AutofillHints.password],
        onFieldSubmitted: (_) => _submitPassword(),
        decoration: InputDecoration(
          helperText: _signUp ? 'At least 8 characters.' : null,
          helperStyle: TextStyle(color: c.textFaint),
          suffixIcon: IconButton(
            tooltip: _showPassword ? 'Hide password' : 'Show password',
            icon: Icon(
              _showPassword ? Icons.visibility_off_outlined : Icons.visibility_outlined,
              size: 20,
              color: c.textFaint,
            ),
            onPressed: () => setState(() => _showPassword = !_showPassword),
          ),
        ),
        validator: (v) {
          final t = v ?? '';
          if (t.isEmpty) return 'Enter your password.';
          if (_signUp && t.length < 8) return 'Use at least 8 characters.';
          return null;
        },
      ),
      ..._errorNotice(),
      const SizedBox(height: AppSpacing.xl),
      PrimaryButton(
        label: _signUp ? 'Create account' : 'Sign in',
        icon: _signUp ? Icons.person_add_alt_outlined : Icons.login_rounded,
        busy: _busy,
        onPressed: _busy ? null : _submitPassword,
      ),
      if (_emailCode) ...[
        const SizedBox(height: AppSpacing.md),
        _link('Use a code instead', _busy ? null : () => _go(_Step.email)),
      ],
    ];
  }
}

/// Field label above an input (web: label + input stacked).
class _FieldLabel extends StatelessWidget {
  const _FieldLabel(this.label, {this.optional = false});

  final String label;
  final bool optional;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return Padding(
      padding: const EdgeInsets.only(bottom: AppSpacing.sm),
      child: Text.rich(
        TextSpan(
          text: label,
          style: context.text.bodyMedium?.copyWith(fontWeight: FontWeight.w500),
          children: [
            if (optional)
              TextSpan(
                text: ' (optional)',
                style: TextStyle(color: c.textFaint, fontWeight: FontWeight.w400),
              ),
          ],
        ),
      ),
    );
  }
}
