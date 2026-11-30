import AppIntents

/// The App Intents extension: what iOS runs when the app isn't running. It carries the Focus
/// filter (`QuietFilter`), so a Focus that starts or ends with Quai closed still reaches Quai Home.
/// It reads the session and the pending reports from the Keychain the app shares with it.
@main
struct QuaiIntents: AppIntentsExtension {}
