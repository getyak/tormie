import CoreLocation
import SwiftUI

/// A user-initiated, bounded request. No background updates or geocoding.
@MainActor @Observable final class CaptureLocation: NSObject, @preconcurrency CLLocationManagerDelegate {
  private(set) var requesting = false
  private(set) var error: String?
  @ObservationIgnored private var manager: CLLocationManager?
  @ObservationIgnored private var timeout: Task<Void, Never>?
  @ObservationIgnored private var completion: ((CaptureLocationSnapshot) -> Void)?
  @ObservationIgnored private var requestedFix = false
  @ObservationIgnored private var startedAt = Date.distantPast

  func request(_ completion: @escaping (CaptureLocationSnapshot) -> Void) {
    cancel(); error = nil; requesting = true; self.completion = completion; startedAt = Date()
    let manager = CLLocationManager()
    self.manager = manager; manager.delegate = self
    manager.desiredAccuracy = kCLLocationAccuracyHundredMeters
    timeout = Task { [weak self] in
      do { try await Task.sleep(for: .seconds(20)) } catch { return }
      self?.fail("Your location wasn’t available. You can keep writing and try again.")
    }
    authorize(manager)
  }
  func cancel() {
    timeout?.cancel(); timeout = nil
    manager?.stopUpdatingLocation(); manager?.delegate = nil; manager = nil
    completion = nil; requesting = false; requestedFix = false
  }
  private func fail(_ message: String) { cancel(); error = message }
  private func authorize(_ manager: CLLocationManager) {
    switch manager.authorizationStatus {
    case .notDetermined: manager.requestWhenInUseAuthorization()
    case .authorizedWhenInUse, .authorizedAlways:
      if !requestedFix { requestedFix = true; manager.requestLocation() }
    case .denied, .restricted: fail("Location access is off. You can enable it for Tormie in Settings, or enter a place yourself.")
    @unknown default: fail("Location is unavailable on this device.")
    }
  }
  func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
    guard requesting, manager === self.manager else { return }
    if manager.authorizationStatus != .notDetermined { authorize(manager) }
  }
  func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
    guard requesting, manager === self.manager else { return }
    guard let location = locations.last(where: {
      CLLocationCoordinate2DIsValid($0.coordinate) && $0.horizontalAccuracy.isFinite && $0.horizontalAccuracy >= 0
        && abs($0.timestamp.timeIntervalSinceNow) < 120 && $0.timestamp >= startedAt.addingTimeInterval(-5)
    }) else { fail("A fresh location wasn’t available. Please try again."); return }
    let snapshot = CaptureLocationSnapshot(latitude: location.coordinate.latitude, longitude: location.coordinate.longitude,
      horizontalAccuracyMeters: location.horizontalAccuracy, capturedAt: ISO8601DateFormatter().string(from: location.timestamp),
      precision: manager.accuracyAuthorization == .fullAccuracy ? "full" : "reduced")
    let callback = completion
    cancel(); callback?(snapshot)
  }
  func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
    guard requesting, manager === self.manager else { return }
    fail("Your location couldn’t be read. Your writing is still here; try again when you’re ready.")
  }
}
