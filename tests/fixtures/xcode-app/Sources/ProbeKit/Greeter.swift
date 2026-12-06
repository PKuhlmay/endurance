import Foundation

/// Lives in a second target (framework) so that cross-module resolution is exercised.
public struct Greeter: Sendable {
    public let name: String

    public init(name: String) {
        self.name = name
    }

    public func greet() -> String {
        "Hello, \(name)"
    }
}
