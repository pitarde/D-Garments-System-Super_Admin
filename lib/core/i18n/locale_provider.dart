import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

/// Supported UI languages: English and Filipino.
const supportedAppLocales = [Locale('en'), Locale('fil')];

/// The language chosen on this device. Defaults to English.
/// Sprint 1 will save it per user profile (`profiles.language`).
final localeProvider = NotifierProvider<LocaleNotifier, Locale>(
  LocaleNotifier.new,
);

class LocaleNotifier extends Notifier<Locale> {
  @override
  Locale build() => const Locale('en');

  void set(Locale locale) => state = locale;
}
