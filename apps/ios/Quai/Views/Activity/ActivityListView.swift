import SwiftUI

/// The Activity tab: everything that plays, then every running activity, as its Live Activity tells it.
struct ActivityListView: View {
    @Environment(Connection.self) private var connection

    private var eyebrow: String {
        let count = connection.playbacks.count + connection.activities.count
        return count == 0 ? String(localized: "Nothing live") : String(localized: "\(count) live")
    }

    var body: some View {
        NavigationStack {
            Screen {
                TabHeader(eyebrow: eyebrow, title: String(localized: "Activity"))
            } content: {
                if connection.playbacks.isEmpty, connection.activities.isEmpty {
                    if connection.lastError == nil {
                        MessageTile(
                            title: String(localized: "Nothing in progress"),
                            message: String(localized: "New titles show up here."),
                            systemImage: "tray",
                            color: Palette.accent
                        )
                    }
                } else {
                    ActivityCards(playbacks: connection.playbacks, activities: connection.activities)
                }
                JournalSection()
            }
            .refreshable {
                await connection.refresh()
                await connection.loadJournal()
            }
        }
    }
}

/// One activity: its flow's symbol and color, the step it's on, its progress or countdown.
struct ActivityRow: View {
    let activity: RunningActivity

    private var details: String {
        var parts = [activity.stepLabel]
        if let remaining = activity.content.remainingSeconds { parts.append(Format.remaining(remaining)) }
        if let speed = activity.content.bytesPerSecond, speed > 0 { parts.append(Format.speed(speed)) }
        if let detail = activity.content.detail { parts.append(detail) }
        if activity.content.tone == .stalled { parts.append(String(localized: "stalled")) }
        return parts.filter { !$0.isEmpty }.joined(separator: " · ")
    }

    var body: some View {
        Tile {
            HStack(spacing: 10) {
                Image(systemName: activity.attributes.icon)
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(activity.tint)
                    .frame(width: 30, height: 30)
                    .background(activity.tint.opacity(0.18), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                Text(activity.attributes.title)
                    .font(QuaiFont.headline)
                    .foregroundStyle(Palette.primaryText)
                    .oneLineUnlessLarge()
                    .truncationMode(.middle)
                Spacer(minLength: 8)
                if let progress = activity.content.progress, activity.content.endsAt == nil {
                    Text(Format.percent(progress))
                        .font(.system(.body, weight: .bold))
                        .monospacedDigit()
                        .foregroundStyle(activity.tint)
                } else if activity.content.endsAt != nil || activity.content.paused != nil {
                    PlaybackClock(content: activity.content)
                }
            }
            if let progress = activity.content.progress {
                ProgressBar(value: progress, color: activity.tint)
            }
            StepTrack(activity: activity)
            Text(details)
                .font(QuaiFont.caption)
                .foregroundStyle(Palette.secondaryText)
        }
    }
}

/// The flow's steps as short segments, lit up to the current one (as on the Lock Screen).
private struct StepTrack: View {
    let activity: RunningActivity

    var body: some View {
        let steps = activity.attributes.steps
        if steps.count > 1 {
            HStack(spacing: 4) {
                ForEach(Array(steps.enumerated()), id: \.element.id) { index, _ in
                    Capsule()
                        .fill(index <= activity.content.step ? activity.tint : Palette.barTrack)
                        .frame(height: 3)
                }
            }
            .accessibilityHidden(true)
        }
    }
}

/// What Quai saw happen, newest first, a page at a time, a card per day under its name.
private struct JournalSection: View {
    @Environment(Connection.self) private var connection
    @State private var loadingOlder = false

    var body: some View {
        if let error = connection.failure(of: \.journal) {
            MessageTile.failure(String(localized: "Can't load the history"), error)
        }
        let days = JournalDay.days(connection.journal)
        ForEach(days) { day in
            VStack(alignment: .leading, spacing: 0) {
                SectionHeader(title: day.title)
                Card(spacing: 16) {
                    ForEach(day.entries, id: \.id) { entry in
                        JournalRow(entry: entry)
                    }
                    if connection.journalHasMore, day.id == days.last?.id { showOlder }
                }
            }
            .padding(.top, 8)
        }
    }

    private var showOlder: some View {
        Button {
            Task {
                loadingOlder = true
                await connection.loadOlderJournal()
                loadingOlder = false
            }
        } label: {
            Text(loadingOlder ? "Loading…" : "Show older")
                .font(QuaiFont.bodyEmphasized)
                .frame(maxWidth: .infinity)
        }
        .disabled(loadingOlder)
    }
}
