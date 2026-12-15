import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import '../../core/i18n/locale_provider.dart';
import '../../core/supabase/server_status.dart';
import '../../l10n/generated/app_localizations.dart';

/// Placeholder Super Admin sign-in (Sprint 0).
/// The Super Admin uses a strong password, not a 6-digit PIN.
/// Real sign-in and lockout come in Sprint 1.
class LoginScreen extends ConsumerStatefulWidget {
  const LoginScreen({super.key});

  @override
  ConsumerState<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends ConsumerState<LoginScreen> {
  final _formKey = GlobalKey<FormState>();
  final _username = TextEditingController();
  final _password = TextEditingController();

  @override
  void dispose() {
    _username.dispose();
    _password.dispose();
    super.dispose();
  }

  void _submit() {
    if (!_formKey.currentState!.validate()) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(content: Text(AppLocalizations.of(context).loginComingSoon)),
    );
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);

    return Scaffold(
      appBar: AppBar(
        title: Text(l10n.appTitle),
        actions: const [_LanguageMenu()],
      ),
      body: Center(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(24),
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 420),
            child: Card(
              child: Padding(
                padding: const EdgeInsets.all(32),
                child: Form(
                  key: _formKey,
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Text(
                        l10n.appFullName,
                        style: theme.textTheme.titleMedium,
                        textAlign: TextAlign.center,
                      ),
                      const SizedBox(height: 4),
                      Text(
                        l10n.portalSubtitle,
                        style: theme.textTheme.labelLarge?.copyWith(
                          color: theme.colorScheme.primary,
                        ),
                        textAlign: TextAlign.center,
                      ),
                      const SizedBox(height: 8),
                      Text(
                        l10n.loginTitle,
                        style: theme.textTheme.headlineMedium,
                        textAlign: TextAlign.center,
                      ),
                      const SizedBox(height: 32),
                      TextFormField(
                        controller: _username,
                        decoration:
                            InputDecoration(labelText: l10n.usernameLabel),
                        textInputAction: TextInputAction.next,
                        autocorrect: false,
                        autofillHints: const [AutofillHints.username],
                        validator: (value) =>
                            (value == null || value.trim().isEmpty)
                                ? l10n.usernameRequired
                                : null,
                      ),
                      const SizedBox(height: 16),
                      TextFormField(
                        controller: _password,
                        decoration:
                            InputDecoration(labelText: l10n.passwordLabel),
                        obscureText: true,
                        autofillHints: const [AutofillHints.password],
                        onFieldSubmitted: (_) => _submit(),
                        validator: (value) => (value == null || value.isEmpty)
                            ? l10n.passwordRequired
                            : null,
                      ),
                      const SizedBox(height: 24),
                      FilledButton(
                        onPressed: _submit,
                        child: Text(l10n.signInButton),
                      ),
                      const SizedBox(height: 24),
                      const _ServerStatusChip(),
                    ],
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _LanguageMenu extends ConsumerWidget {
  const _LanguageMenu();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = AppLocalizations.of(context);
    return PopupMenuButton<Locale>(
      tooltip: l10n.languageLabel,
      icon: const Icon(Icons.language),
      onSelected: ref.read(localeProvider.notifier).set,
      itemBuilder: (context) => const [
        PopupMenuItem(value: Locale('en'), child: Text('English')),
        PopupMenuItem(value: Locale('fil'), child: Text('Filipino')),
      ],
    );
  }
}

class _ServerStatusChip extends ConsumerWidget {
  const _ServerStatusChip();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = AppLocalizations.of(context);
    final status = ref.watch(serverStatusProvider);

    final (IconData icon, Color color, String label) = switch (status) {
      AsyncData(value: ServerStatus.online) =>
        (Icons.cloud_done, Colors.green, l10n.serverOnline),
      AsyncData(value: ServerStatus.notConfigured) =>
        (Icons.settings, Colors.orange, l10n.serverNotConfigured),
      AsyncData() || AsyncError() =>
        (Icons.cloud_off, Colors.red, l10n.serverOffline),
      _ => (Icons.cloud_sync, Colors.grey, l10n.serverChecking),
    };

    return Center(
      child: ActionChip(
        avatar: Icon(icon, color: color),
        label: Text(label),
        onPressed: () => ref.invalidate(serverStatusProvider),
      ),
    );
  }
}
