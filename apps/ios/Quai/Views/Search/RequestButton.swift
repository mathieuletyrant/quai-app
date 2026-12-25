/// The button a search result offers: add (or request) the title, or more seasons of a series.
enum RequestButton {
    case request
    case moreSeasons

    /// "Add", "Request more seasons": an iPhone that requests through Seerr requests.
    func label(requests: Bool, short: Bool = false) -> String {
        switch self {
        case .request: requests ? "Request" : "Add"
        case .moreSeasons: short ? "More" : (requests ? "Request more seasons" : "Add more seasons")
        }
    }
}
