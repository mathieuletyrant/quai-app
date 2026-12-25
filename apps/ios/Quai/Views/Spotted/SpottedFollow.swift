import Foundation

typealias IdentificationState = Components.Schemas.IdentificationState

extension IdentificationState {
    /// Queued or processing: Spotarr still works on it, so its Share is read again.
    var isIdentifying: Bool { self == .queued || self == .processing }
}

/// How often Spotted and a Share's page read again while an Identification is on its way (GLOSSARY: Follow).
enum SpottedFollow {
    static let period = Duration.seconds(3)
}
