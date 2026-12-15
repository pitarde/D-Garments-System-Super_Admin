/// Build-time settings, passed with `--dart-define-from-file=env.json`.
///
/// `env.json` is git-ignored. Copy `env.example.json` to create it.
/// Only the public Supabase URL and publishable key belong here:
/// never put the secret key or the database password in the app.
abstract final class Env {
  static const supabaseUrl = String.fromEnvironment('SUPABASE_URL');
  static const supabasePublishableKey =
      String.fromEnvironment('SUPABASE_PUBLISHABLE_KEY');

  static bool get isSupabaseConfigured =>
      supabaseUrl.isNotEmpty && supabasePublishableKey.isNotEmpty;
}
