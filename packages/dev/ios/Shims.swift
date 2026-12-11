import Foundation

// The only app piece the render host replaces: networking (no network in a render).

final class APIClient {
    static let shared = APIClient()
    func absoluteURL(_ path: String) -> URL? { URL(string: path) }
}
