import SwiftUI

// The only app pieces the render host replaces: networking. An avatar with a
// picture URL draws its initials placeholder here (no network in a render).

final class APIClient {
    static let shared = APIClient()
    func absoluteURL(_ path: String) -> URL? { URL(string: path) }
}

struct RemoteImage<Placeholder: View>: View {
    let url: URL
    var maxDimension: CGFloat = 0
    var contentMode: ContentMode = .fill
    @ViewBuilder let placeholder: () -> Placeholder
    init(url: URL, maxDimension: CGFloat = 0, contentMode: ContentMode = .fill, @ViewBuilder placeholder: @escaping () -> Placeholder) {
        self.url = url; self.maxDimension = maxDimension; self.contentMode = contentMode; self.placeholder = placeholder
    }
    var body: some View { placeholder() }
}
