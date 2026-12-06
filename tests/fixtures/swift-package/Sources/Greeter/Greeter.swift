/// Says hello to somebody.
public struct Greeter {
  public let greeting: String

  public init(greeting: String = "Hello") {
    self.greeting = greeting
  }

  /// Builds the sentence for one name.
  public func greet(name: String) -> String {
    "\(greeting), \(name)!"
  }
}
