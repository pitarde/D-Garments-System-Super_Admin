import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:http/http.dart' as http;

import '../config/env.dart';

enum ServerStatus { notConfigured, online, offline }

/// Checks that the Supabase project can be reached with the publishable key.
final serverStatusProvider = FutureProvider<ServerStatus>((ref) async {
  if (!Env.isSupabaseConfigured) return ServerStatus.notConfigured;
  try {
    final response = await http
        .get(
          Uri.parse('${Env.supabaseUrl}/auth/v1/health'),
          headers: {'apikey': Env.supabasePublishableKey},
        )
        .timeout(const Duration(seconds: 8));
    return response.statusCode == 200
        ? ServerStatus.online
        : ServerStatus.offline;
  } catch (_) {
    return ServerStatus.offline;
  }
});
