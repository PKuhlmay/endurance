import Foundation

/// Same target as ContentView.swift: a plain cross-file symbol.
struct Counter {
    private(set) var value = 0

    mutating func increment() {
        value += 1
    }
}
