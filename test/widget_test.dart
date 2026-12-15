import 'package:d_garments_portal/app.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

void main() {
  testWidgets('Portal sign-in requires username and password', (tester) async {
    await tester.pumpWidget(const ProviderScope(child: DGarmentsPortal()));
    await tester.pumpAndSettle();

    expect(find.text('Super Admin Portal'), findsOneWidget);

    await tester.tap(find.byType(FilledButton));
    await tester.pump();
    expect(find.text('Please enter your username.'), findsOneWidget);
    expect(find.text('Please enter your password.'), findsOneWidget);

    await tester.enterText(find.byType(TextFormField).at(0), 'ken');
    await tester.enterText(find.byType(TextFormField).at(1), 'a-strong-password');
    await tester.tap(find.byType(FilledButton));
    await tester.pump();
    expect(find.text('Please enter your password.'), findsNothing);
  });

  testWidgets('Language switches to Filipino', (tester) async {
    await tester.pumpWidget(const ProviderScope(child: DGarmentsPortal()));
    await tester.pumpAndSettle();

    await tester.tap(find.byIcon(Icons.language));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Filipino'));
    await tester.pumpAndSettle();

    expect(find.text('Portal ng Super Admin'), findsOneWidget);
  });
}
