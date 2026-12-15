import UIKit
import Capacitor

/// Root view controller (Main.storyboard). Capacitor 7 only finds plugins from npm packages
/// by itself; local plugins in this project are registered here.
class BibleZViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(UnlockPlugin())
    }
}
