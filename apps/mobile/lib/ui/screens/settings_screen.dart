import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../state/app_store.dart';
import '../../state/sing_sync.dart';
import '../tabs.dart';
import '../theme.dart';
import '../widgets/common.dart';
import '../widgets/song_rows.dart';
import '../widgets/sync_panel.dart';
import '../widgets/theme_toggle.dart';
import 'auth_screen.dart';

/// Left inset of the hairlines in a settings group (past the row icon).
const double settingsRowIndent = AppSpacing.lg + 22 + AppSpacing.md + 2;

/// What Pro adds (shown only while billing is on).
const _proPerks = [
  'Unlimited songs',
  'Studio-quality AI voices & stems',
  'Full coach plan + weekly reports',
  'Download songs and takes',
];

/// Drops what this phone keeps that isn't on the account: take recordings
/// (uploaded or not) and an unsent voice-test recording. Everything saved to
/// the account is loaded again from the server; the session stays signed in.
void clearThisPhone(AppStore store) => unawaited(store.clearLocalData());

/// Settings: account, plan (only while billing is on), appearance, practice
/// reminders, privacy, server address and version. Opens from Profile.
class SettingsScreen extends StatefulWidget {
  const SettingsScreen({super.key});

  @override
  State<SettingsScreen> createState() => _SettingsScreenState();
}

class _SettingsScreenState extends State<SettingsScreen> {
  // Local-only settings for the preview.
  bool _notifications = true;
  bool _headphonesReminder = true;
  bool _signingOut = false;
  String? _message;

  /// The account has shown once: a reload (sign out, clearing) keeps the page up.
  bool _shown = false;

  /// How late this phone's headphones play (see [SingSync]).
  final _sync = SingSync();
  int _headphonesMs = 0;

  @override
  void initState() {
    super.initState();
    _sync.headphonesDelayMs().then((v) {
      if (mounted) setState(() => _headphonesMs = v);
    });
  }

  void _setHeadphones(int v) {
    HapticFeedback.selectionClick();
    setState(() => _headphonesMs = v.clamp(0, SingSync.maxHeadphonesMs));
    unawaited(_sync.setHeadphonesDelayMs(_headphonesMs));
  }

  Future<void> _openHeadphones(BuildContext context) => showModalBottomSheet<void>(
    context: context,
    backgroundColor: context.colors.bg,
    showDragHandle: true,
    builder: (ctx) => StatefulBuilder(
      builder: (ctx, setSheet) => SyncPanel(
        headphonesMs: _headphonesMs,
        onHeadphones: (v) {
          _setHeadphones(v);
          setSheet(() {});
        },
      ),
    ),
  );

  @override
  Widget build(BuildContext context) {
    final store = AppScope.of(context);
    final c = context.colors;
    final user = store.user;
    final bottomPad = AppSpacing.xxl + MediaQuery.paddingOf(context).bottom;
    // While billing is off (the default) SongMate is free: no plan, credits or upgrade UI.
    final billing = store.billingEnabled ? store.billing : null;
    if (user != null) _shown = true;

    return Scaffold(
      backgroundColor: c.bg,
      appBar: AppBar(
        backgroundColor: c.bg,
        surfaceTintColor: Colors.transparent,
        scrolledUnderElevation: 0,
        title: const Text('Settings'),
      ),
      body: user == null && store.me.isPending && !_shown
          ? const LoadingView(label: 'Loading your account…')
          : user == null && store.me.hasError && !_shown
          ? ErrorView(error: store.me.error!, title: "Couldn't load your account", onRetry: store.loadMe)
          : ListView(
              padding: EdgeInsets.fromLTRB(AppSpacing.xl, AppSpacing.sm, AppSpacing.xl, bottomPad),
              children: [
                if (_message != null) ...[Notice(child: Text(_message!)), const SizedBox(height: AppSpacing.xl)],
                if (store.signedIn)
                  SettingsGroup(
                    title: 'Account',
                    children: [
                      _AccountRow(name: user?.displayName, email: store.email),
                      GroupRow(
                        icon: Icons.logout_rounded,
                        title: _signingOut ? 'Signing out…' : 'Sign out',
                        onTap: _signingOut ? null : () => _confirmSignOut(context),
                        trailing: _signingOut
                            ? SizedBox(
                                width: 16,
                                height: 16,
                                child: CircularProgressIndicator(strokeWidth: 1.8, color: c.textMuted),
                              )
                            : const SizedBox.shrink(),
                      ),
                    ],
                  )
                else
                  SettingsGroup(
                    title: 'Account',
                    note:
                        "You're using Melody as a guest. Create an account to keep your songs, takes and voice profile.",
                    children: [
                      GroupRow(
                        icon: Icons.person_add_alt_outlined,
                        title: 'Create account',
                        onTap: () => pushPage(context, const AuthScreen(signUp: true)),
                      ),
                      GroupRow(
                        icon: Icons.login_rounded,
                        title: 'Sign in',
                        onTap: () => pushPage(context, const AuthScreen()),
                      ),
                    ],
                  ),
                if (billing != null) ...[const SizedBox(height: AppSpacing.xxl), PlanGroup(billing: billing)],
                const SizedBox(height: AppSpacing.xxl),
                Text('Appearance', style: context.text.headlineSmall),
                const SizedBox(height: AppSpacing.md),
                const ThemeModeSelector(),
                const SizedBox(height: AppSpacing.xxl),
                SettingsGroup(
                  title: 'Practice',
                  children: [
                    _SwitchRow(
                      icon: Icons.headphones_outlined,
                      title: 'Headphones reminder',
                      value: _headphonesReminder,
                      onChanged: (v) => setState(() => _headphonesReminder = v),
                    ),
                    GroupRow(
                      icon: Icons.bluetooth_audio_rounded,
                      title: 'Headphones delay',
                      subtitle: _headphonesMs == 0 ? 'None' : '$_headphonesMs ms',
                      onTap: () => _openHeadphones(context),
                    ),
                    _SwitchRow(
                      icon: Icons.notifications_none_rounded,
                      title: 'Daily practice reminder',
                      value: _notifications,
                      onChanged: (v) => setState(() => _notifications = v),
                    ),
                  ],
                ),
                const SizedBox(height: AppSpacing.xxl),
                SettingsGroup(
                  title: 'Privacy',
                  note:
                      "Clearing this phone removes takes that aren't uploaded yet and an unsent voice recording. "
                      'Everything saved to your account stays.',
                  children: [
                    GroupRow(
                      icon: Icons.mic_none_rounded,
                      title: 'Your voice data',
                      onTap: () => _openProfile(context),
                    ),
                    GroupRow(
                      icon: Icons.shield_outlined,
                      title: 'How Melody uses your voice',
                      subtitle: 'Pitch is detected on your phone',
                      onTap: () => showPrivacySheet(context),
                    ),
                    GroupRow(
                      icon: Icons.restart_alt_rounded,
                      title: 'Clear this phone',
                      onTap: () => _confirmClear(context),
                      trailing: const SizedBox.shrink(),
                    ),
                  ],
                ),
                const SizedBox(height: AppSpacing.xxl),
                SettingsGroup(
                  title: 'Connection',
                  children: [
                    GroupRow(
                      icon: Icons.dns_outlined,
                      title: 'Server',
                      subtitle: store.api.baseUrl,
                      onTap: () => _editServer(context),
                    ),
                  ],
                ),
                const SizedBox(height: AppSpacing.xl),
                Center(
                  child: Text('Melody by Aashita · preview v0.1', style: context.text.bodySmall?.copyWith(color: c.textFaint)),
                ),
              ],
            ),
    );
  }

  /// "Your voice data" lives on the Profile tab.
  void _openProfile(BuildContext context) {
    AppScope.read(context).setTab(AppTab.profile);
    Navigator.of(context).popUntil((r) => r.isFirst);
  }

  Future<void> _confirmSignOut(BuildContext context) async {
    final store = AppScope.read(context);
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Sign out?'),
        content: const Text(
          'Your songs, takes and voice profile stay on your account. Sign in again to get them back.',
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          TextButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Sign out')),
        ],
      ),
    );
    if (ok != true || !context.mounted) return;
    setState(() => _signingOut = true);
    try {
      await store.signOut();
      if (mounted) setState(() => _message = "Signed out. You're back on the guest account.");
    } on ApiException catch (e) {
      if (context.mounted) showError(context, e);
    } finally {
      if (mounted) setState(() => _signingOut = false);
    }
  }

  Future<void> _confirmClear(BuildContext context) async {
    final store = AppScope.read(context);
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Clear this phone?'),
        content: const Text("Clear takes that aren't uploaded yet and an unsent voice recording from this phone?"),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          TextButton(
            onPressed: () => Navigator.pop(ctx, true),
            child: Text(
              'Clear',
              style: TextStyle(color: ctx.colors.danger, fontWeight: FontWeight.w700),
            ),
          ),
        ],
      ),
    );
    if (ok != true || !context.mounted) return;
    HapticFeedback.mediumImpact();
    final messenger = ScaffoldMessenger.of(context);
    clearThisPhone(store);
    setState(() => _message = null);
    // A snack bar: the row is far down the page, out of sight of the notice at the top.
    messenger.showSnackBar(const SnackBar(content: Text('This phone was cleared.')));
  }

  /// Lets testers point the app at another API (e.g. a new tunnel address).
  /// The address is used from the next launch.
  Future<void> _editServer(BuildContext context) async {
    final store = AppScope.read(context);
    final ctrl = TextEditingController(text: store.api.baseUrl);
    String? error;
    final saved = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDialog) => AlertDialog(
          title: const Text('Server address'),
          content: TextField(
            controller: ctrl,
            autofocus: true,
            keyboardType: TextInputType.url,
            autocorrect: false,
            decoration: InputDecoration(hintText: 'https://….trycloudflare.com', errorText: error),
          ),
          actions: [
            TextButton(
              onPressed: () async {
                await store.saveApiBaseUrl(null);
                if (ctx.mounted) Navigator.pop(ctx, true);
              },
              child: const Text('Reset'),
            ),
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
            TextButton(
              onPressed: () async {
                try {
                  await store.saveApiBaseUrl(ctrl.text);
                  if (ctx.mounted) Navigator.pop(ctx, true);
                } on FormatException catch (e) {
                  setDialog(() => error = e.message);
                }
              },
              child: const Text('Save'),
            ),
          ],
        ),
      ),
    );
    ctrl.dispose();
    if (saved == true && context.mounted) {
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(const SnackBar(content: Text('Saved. Close and reopen Melody to connect to it.')));
    }
  }
}

/// "How SongMate uses your voice": what is kept where.
void showPrivacySheet(BuildContext context) {
  showModalBottomSheet<void>(
    context: context,
    builder: (ctx) => SafeArea(
      top: false,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(AppSpacing.xl, 0, AppSpacing.xl, AppSpacing.xl),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text('Your voice, your data', style: ctx.text.titleLarge),
            const SizedBox(height: AppSpacing.md),
            for (final t in const [
              'Pitch is detected on your phone while a singing screen is open.',
              'Your voice profile (range, voice type and scores) is saved on the Melody server so your coach plan follows you.',
              'Your consent-phrase recording is saved with it to prove the profile is yours, and is deleted with your voice data.',
              'You can delete your voice data any time from Profile.',
            ])
              Padding(
                padding: const EdgeInsets.only(bottom: AppSpacing.sm),
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Padding(
                      padding: const EdgeInsets.only(top: 3),
                      child: Icon(Icons.check_circle_outline_rounded, color: ctx.colors.success, size: 16),
                    ),
                    const SizedBox(width: AppSpacing.sm),
                    Expanded(
                      child: Text(t, style: ctx.text.bodyMedium?.copyWith(color: ctx.colors.textMuted)),
                    ),
                  ],
                ),
              ),
          ],
        ),
      ),
    ),
  );
}

/// A titled settings block: heading, a [ListGroup] of rows, and an optional
/// muted note under it.
class SettingsGroup extends StatelessWidget {
  const SettingsGroup({super.key, this.title, this.note, required this.children});

  final String? title;
  final String? note;
  final List<Widget> children;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (title != null) ...[Text(title!, style: context.text.headlineSmall), const SizedBox(height: AppSpacing.md)],
        ListGroup(dividerIndent: settingsRowIndent, children: children),
        if (note != null) ...[
          const SizedBox(height: AppSpacing.sm),
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: AppSpacing.xs),
            child: Text(note!, style: context.text.bodySmall?.copyWith(color: c.textMuted, height: 1.4)),
          ),
        ],
      ],
    );
  }
}

/// The signed-in account: name and email.
class _AccountRow extends StatelessWidget {
  const _AccountRow({required this.name, required this.email});

  final String? name;
  final String? email;

  @override
  Widget build(BuildContext context) {
    final hasName = (name ?? '').trim().isNotEmpty;
    return GroupRow(
      icon: Icons.verified_user_outlined,
      color: context.colors.success,
      title: hasName ? name! : (email ?? 'Signed in'),
      subtitle: hasName ? email : null,
      trailing: const SizedBox.shrink(),
    );
  }
}

/// Plan and credits. Only shown while billing is on. Payments aren't live
/// yet, so the upgrade button is disabled and shows no price.
class PlanGroup extends StatelessWidget {
  const PlanGroup({super.key, required this.billing});

  final BillingInfo billing;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final pro = billing.isPro;
    final unlimited = pro || billing.unlimited;
    final reset = billing.creditsResetAt;
    return SettingsGroup(
      title: 'Plan',
      children: [
        Padding(
          padding: const EdgeInsets.all(AppSpacing.lg),
          child: Row(
            children: [
              IconBadge(Icons.workspace_premium_outlined, color: pro ? c.accent3 : c.textMuted),
              const SizedBox(width: AppSpacing.md),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      pro ? 'Melody Pro' : 'Free plan',
                      style: context.text.titleSmall?.copyWith(fontWeight: FontWeight.w600),
                    ),
                    Text(
                      unlimited
                          ? 'Unlimited songs.'
                          : '${billing.dailyFreeCredits} free songs a day'
                                '${reset != null ? ', next top-up ${formatResetTime(reset)}' : ''}.',
                      style: context.text.bodySmall?.copyWith(color: c.textMuted),
                    ),
                  ],
                ),
              ),
              if (!unlimited) ...[
                const SizedBox(width: AppSpacing.sm),
                Text.rich(
                  TextSpan(
                    children: [
                      TextSpan(
                        text: '${billing.songCredits}',
                        style: monoStyle(fontSize: 20, fontWeight: FontWeight.w700, color: c.text),
                      ),
                      const TextSpan(text: ' left'),
                    ],
                  ),
                  style: context.text.bodySmall?.copyWith(color: c.textMuted),
                ),
              ],
            ],
          ),
        ),
        if (!pro)
          Padding(
            padding: const EdgeInsets.all(AppSpacing.lg),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text('Melody Pro', style: context.text.titleSmall?.copyWith(fontWeight: FontWeight.w600)),
                const SizedBox(height: AppSpacing.sm),
                for (final p in _proPerks)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 6),
                    child: Row(
                      children: [
                        Icon(Icons.check_rounded, size: 16, color: c.success),
                        const SizedBox(width: AppSpacing.sm),
                        Expanded(child: Text(p, style: context.text.bodyMedium)),
                      ],
                    ),
                  ),
                const SizedBox(height: AppSpacing.sm),
                // No checkout yet (payments aren't integrated): the plan only changes on the server.
                GhostButton(label: 'Upgrade to Pro (coming soon)', onPressed: null, color: c.textFaint),
              ],
            ),
          ),
      ],
    );
  }
}

/// Settings switch row (for a [ListGroup]).
class _SwitchRow extends StatelessWidget {
  const _SwitchRow({required this.icon, required this.title, required this.value, required this.onChanged});

  final IconData icon;
  final String title;
  final bool value;
  final ValueChanged<bool> onChanged;

  @override
  Widget build(BuildContext context) {
    void toggle(bool v) {
      HapticFeedback.selectionClick();
      onChanged(v);
    }

    return Semantics(
      toggled: value,
      child: GroupRow(
        icon: icon,
        title: title,
        onTap: () => toggle(!value),
        trailing: SizedBox(
          height: 24,
          child: Switch.adaptive(value: value, onChanged: toggle),
        ),
      ),
    );
  }
}
