// ignore: unused_import
import 'package:intl/intl.dart' as intl;

import 'app_localizations.dart';

// ignore_for_file: type=lint

/// The translations for English (`en`).
class AppLocalizationsEn extends AppLocalizations {
  AppLocalizationsEn([String locale = 'en']) : super(locale);

  @override
  String get appTitle => 'D-Garments Portal';

  @override
  String get appFullName => 'Dina\'s Garments Piece-Rate System';

  @override
  String get portalSubtitle => 'Super Admin Portal';

  @override
  String get loginTitle => 'Sign in';

  @override
  String get usernameLabel => 'Username';

  @override
  String get passwordLabel => 'Password';

  @override
  String get signInButton => 'Sign in';

  @override
  String get usernameRequired => 'Please enter your username.';

  @override
  String get passwordRequired => 'Please enter your password.';

  @override
  String get loginComingSoon =>
      'Sign-in will work in Sprint 1 (Accounts and Login).';

  @override
  String get languageLabel => 'Language';

  @override
  String get serverChecking => 'Checking server connection…';

  @override
  String get serverOnline => 'Server connected';

  @override
  String get serverOffline => 'No connection to the server';

  @override
  String get serverNotConfigured => 'Server not set up (env.json missing)';
}
