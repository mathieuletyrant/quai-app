/// The button a search result offers: add (or request) the title, or more seasons of a series.
enum RequestButton {
    case request
    case moreSeasons

    /// "Add", "Request more seasons": an iPhone that requests through Seerr requests.
    func label(requests: Bool, short: Bool = false) -> String {
        switch self {
        case .request: requests ? String(localized: "Request") : String(localized: "Add")
        case .moreSeasons: short ? String(localized: "More") : (requests ? String(localized: "Request more seasons") : String(localized: "Add more seasons"))
        }
    }
}
