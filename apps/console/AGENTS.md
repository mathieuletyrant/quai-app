# Console

- The console sets Quai up (Settings, Services, Trackers, iPhones) and shows the Journal. What's used day to day, and
  what each iPhone sets, lives in the iOS app only: no console page, no `/console-api` route for it.
- A page reads as a short list of sections; a new look adds or extends a `ui/` component; delete what nothing imports.
- Read with `useLoad`, show with `<Async state loading offline failed>`, report with `<ErrorCallout unlessOffline>`;
  empty and not-configured are early returns. Rows are named components with explicit props.
- Text and logic stay out of the markup: labels are small named functions next to the page, or in `format.ts`.
