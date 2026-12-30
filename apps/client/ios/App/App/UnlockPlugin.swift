import Foundation
import Capacitor
import StoreKit

/// Trial and one-time unlock of the iOS app (docs/ENTWICKLUNG.md, "iOS: Testzeit und Vollversion").
///
/// Reports facts only; the decision (locked or not) is `unlockState()` in packages/core.
/// - Start of the trial: Apple-signed date of the free purchase "14-day Trial"
///   (`de.biblez.app.trial14`, App Review Guideline 3.1.1). Bound to the Apple ID: installing
///   again or another device does not start a new trial.
/// - Purchase: verified, not revoked entitlement for `de.biblez.app.full` (StoreKit 2, iOS 15+).
/// - Anything failing or unverified is reported as `error`; the app then stays open (fail open).
///
/// Registered in `BibleZViewController.capacitorDidLoad()` (local plugin, no npm package).
@objc(UnlockPlugin)
public class UnlockPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "UnlockPlugin"
    public let jsName = "Unlock"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "product", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "purchase", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "startTrial", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "restore", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "debugSetTrial", returnType: CAPPluginReturnPromise),
    ]

    static let productId = "de.biblez.app.full"
    static let trialProductId = "de.biblez.app.trial14"
    private static let debugStartKey = "biblez.unlock.debugTrialStart"

    private var updatesTask: Task<Void, Never>?

    override public func load() {
        if #available(iOS 15.0, *) {
            updatesTask = Task.detached(priority: .background) { [weak self] in
                // purchases from other devices, Ask to Buy approvals, refunds, restored purchases
                for await update in Transaction.updates {
                    if case .verified(let transaction) = update {
                        await transaction.finish()
                    }
                    await self?.notifyChanged()
                }
            }
        }
    }

    deinit {
        updatesTask?.cancel()
    }

    // MARK: - methods

    @objc func status(_ call: CAPPluginCall) {
        Task {
            call.resolve(await self.currentStatus())
        }
    }

    /// The product with its localized price (as set in App Store Connect).
    @objc func product(_ call: CAPPluginCall) {
        guard #available(iOS 15.0, *) else {
            call.reject("StoreKit 2 needs iOS 15", "unsupported")
            return
        }
        Task {
            do {
                guard let product = try await Product.products(for: [Self.productId]).first else {
                    call.reject("Product not found", "productNotFound")
                    return
                }
                call.resolve([
                    "id": product.id,
                    "displayPrice": product.displayPrice,
                    "displayName": product.displayName,
                ])
            } catch {
                call.reject("Loading the product failed", Self.errorCode(error), error)
            }
        }
    }

    @objc func purchase(_ call: CAPPluginCall) {
        buy(Self.productId, call)
    }

    /// Starts the trial: "buys" the free 14-day Trial. If this Apple ID already had it, the
    /// App Store returns the first transaction, with the first date.
    @objc func startTrial(_ call: CAPPluginCall) {
        buy(Self.trialProductId, call)
    }

    private func buy(_ productId: String, _ call: CAPPluginCall) {
        guard #available(iOS 15.0, *) else {
            call.reject("StoreKit 2 needs iOS 15", "unsupported")
            return
        }
        Task {
            do {
                guard let product = try await Product.products(for: [productId]).first else {
                    call.reject("Product not found", "productNotFound")
                    return
                }
                let result = try await product.purchase()
                var outcome = "cancelled"
                switch result {
                case .success(let verification):
                    switch verification {
                    case .verified(let transaction):
                        await transaction.finish()
                        outcome = "purchased"
                    case .unverified:
                        outcome = "unverified"
                    }
                case .pending:
                    // Ask to Buy or Strong Customer Authentication: arrives later via Transaction.updates
                    outcome = "pending"
                case .userCancelled:
                    outcome = "cancelled"
                @unknown default:
                    outcome = "cancelled"
                }
                let status = await self.currentStatus()
                self.notifyListeners("unlockChanged", data: status)
                call.resolve(["result": outcome, "status": status])
            } catch {
                call.reject("Purchase failed", Self.errorCode(error), error)
            }
        }
    }

    /// "Käufe wiederherstellen": syncs the transactions with the App Store (may ask to sign in).
    @objc func restore(_ call: CAPPluginCall) {
        guard #available(iOS 15.0, *) else {
            call.reject("StoreKit 2 needs iOS 15", "unsupported")
            return
        }
        Task {
            do {
                try await AppStore.sync()
                let status = await self.currentStatus()
                self.notifyListeners("unlockChanged", data: status)
                call.resolve(status)
            } catch {
                call.reject("Restoring purchases failed", Self.errorCode(error), error)
            }
        }
    }

    /// Developer switch (only outside production): simulate an expired or a fresh trial.
    /// mode: "expired" | "fresh" | "reset" (back to the real trial).
    @objc func debugSetTrial(_ call: CAPPluginCall) {
        Task {
            let environment = await self.currentEnvironment()
            guard environment == "sandbox" || environment == "xcode" else {
                call.reject("Only outside production", "notAllowed")
                return
            }
            let defaults = UserDefaults.standard
            let now = Date().timeIntervalSince1970
            switch call.getString("mode") ?? "reset" {
            case "expired":
                defaults.set(now - 15 * 86_400, forKey: Self.debugStartKey)
            case "fresh":
                defaults.set(now, forKey: Self.debugStartKey)
            default:
                defaults.removeObject(forKey: Self.debugStartKey)
            }
            let status = await self.currentStatus()
            self.notifyListeners("unlockChanged", data: status)
            call.resolve(status)
        }
    }

    // MARK: - status

    private func notifyChanged() async {
        notifyListeners("unlockChanged", data: await currentStatus())
    }

    /// { trialStartedAt (ms) | null (not started), trialSource, purchased, environment, error? }
    private func currentStatus() async -> [String: Any] {
        var errors: [String] = []
        var environment = "unknown"
        var trialStartedAt: Date?
        var trialSource = "appStore"

        if #available(iOS 16.0, *) {
            do {
                switch try await AppTransaction.shared {
                case .verified(let transaction):
                    environment = Self.environmentName(transaction.environment)
                case .unverified(let transaction, _):
                    environment = Self.environmentName(transaction.environment)
                    errors.append("unverified")
                }
            } catch {
                errors.append(Self.errorCode(error))
            }
        } else if #available(iOS 15.0, *) {
            environment = Self.receiptEnvironment()
        } else {
            errors.append("unsupported")
        }

        if #available(iOS 15.0, *) {
            // the latest transaction, even a revoked one: a refund of 0 € is no new trial
            switch await Transaction.latest(for: Self.trialProductId) {
            case .verified(let transaction):
                trialStartedAt = transaction.originalPurchaseDate
            case .unverified:
                errors.append("unverified")
            case nil:
                break
            }
        }
        if environment != "production", let debugStart = UserDefaults.standard.object(forKey: Self.debugStartKey) as? Double {
            trialStartedAt = Date(timeIntervalSince1970: debugStart)
            trialSource = "developer"
        }

        var purchased = false
        if #available(iOS 15.0, *) {
            for await entitlement in Transaction.currentEntitlements {
                switch entitlement {
                case .verified(let transaction):
                    if transaction.productID == Self.productId && transaction.revocationDate == nil {
                        purchased = true
                    }
                case .unverified(let transaction, _):
                    if transaction.productID == Self.productId {
                        errors.append("unverified")
                    }
                }
            }
        }

        var result: [String: Any] = [
            "purchased": purchased,
            "environment": environment,
            "trialSource": trialSource,
        ]
        if let trialStartedAt = trialStartedAt {
            result["trialStartedAt"] = trialStartedAt.timeIntervalSince1970 * 1000
        } else {
            result["trialStartedAt"] = NSNull()
        }
        if let first = errors.first {
            result["error"] = first
        }
        return result
    }

    private func currentEnvironment() async -> String {
        if #available(iOS 16.0, *) {
            if let result = try? await AppTransaction.shared {
                switch result {
                case .verified(let transaction):
                    return Self.environmentName(transaction.environment)
                case .unverified(let transaction, _):
                    return Self.environmentName(transaction.environment)
                }
            }
            return "unknown"
        }
        return Self.receiptEnvironment()
    }

    @available(iOS 16.0, *)
    private static func environmentName(_ environment: AppStore.Environment) -> String {
        if environment == .production { return "production" }
        if environment == .sandbox { return "sandbox" }
        if environment == .xcode { return "xcode" }
        return "unknown"
    }

    /// Below iOS 16: TestFlight and sandbox installs have a receipt named "sandboxReceipt".
    private static func receiptEnvironment() -> String {
        #if targetEnvironment(simulator)
        return "xcode"
        #else
        return Bundle.main.appStoreReceiptURL?.lastPathComponent == "sandboxReceipt" ? "sandbox" : "production"
        #endif
    }

    private static func errorCode(_ error: Error) -> String {
        if #available(iOS 15.0, *) {
            if let storeError = error as? StoreKitError {
                switch storeError {
                case .userCancelled: return "cancelled"
                case .networkError: return "network"
                case .systemError: return "system"
                case .notAvailableInStorefront: return "notAvailable"
                case .notEntitled: return "notEntitled"
                case .unknown: return "unknown"
                default: return "storekit"
                }
            }
            if let purchaseError = error as? Product.PurchaseError {
                switch purchaseError {
                case .purchaseNotAllowed: return "notAllowed"
                case .productUnavailable: return "productNotFound"
                default: return "storekit"
                }
            }
        }
        return "unknown"
    }
}
