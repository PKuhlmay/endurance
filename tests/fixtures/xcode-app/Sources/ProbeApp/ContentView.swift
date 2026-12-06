import ProbeKit
import SwiftUI

struct ContentView: View {
    @State private var counter = Counter()
    private let greeter = Greeter(name: "Endurance")

    var body: some View {
        VStack {
            Text(greeter.greet())
            Text("\(counter.value)")
            Button("Add") { counter.increment() }
        }
    }
}
