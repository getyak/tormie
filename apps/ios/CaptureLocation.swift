import CoreLocation
import MapKit
import SwiftUI

/// One user-initiated fix, resolved to a city and optional district.
@MainActor @Observable final class CaptureLocation: NSObject, @preconcurrency CLLocationManagerDelegate {
  private(set) var requesting = false
  private(set) var error: String?
  @ObservationIgnored private var manager: CLLocationManager?
  @ObservationIgnored private var timeout: Task<Void, Never>?
  @ObservationIgnored private var lookup: Task<Void, Never>?
  @ObservationIgnored private var geocoder: MKReverseGeocodingRequest?
  @ObservationIgnored private var completion: ((CapturePlace) -> Void)?
  @ObservationIgnored private var requestedFix = false
  @ObservationIgnored private var startedAt = Date.distantPast

  func request(_ completion: @escaping (CapturePlace) -> Void) {
    cancel(); requesting = true; self.completion = completion; startedAt = Date()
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
    lookup?.cancel(); lookup = nil
    geocoder?.cancel(); geocoder = nil
    manager?.stopUpdatingLocation(); manager?.delegate = nil; manager = nil
    completion = nil; requesting = false; requestedFix = false; error = nil
  }
  private func fail(_ message: String) { cancel(); error = message }
  private func authorize(_ manager: CLLocationManager) {
    switch manager.authorizationStatus {
    case .notDetermined: manager.requestWhenInUseAuthorization()
    case .authorizedWhenInUse, .authorizedAlways:
      if !requestedFix { requestedFix = true; manager.requestLocation() }
    case .denied, .restricted: fail("Location access is off. Enable it in Settings to add a place.")
    @unknown default: fail("Location is unavailable on this device.")
    }
  }
  func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
    guard requesting, manager === self.manager, lookup == nil else { return }
    if manager.authorizationStatus != .notDetermined { authorize(manager) }
  }
  func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
    guard requesting, manager === self.manager, lookup == nil else { return }
    guard let location = locations.last(where: {
      CLLocationCoordinate2DIsValid($0.coordinate) && $0.horizontalAccuracy.isFinite && $0.horizontalAccuracy >= 0
        && abs($0.timestamp.timeIntervalSinceNow) < 120 && $0.timestamp >= startedAt.addingTimeInterval(-5)
    }) else { fail("A fresh location wasn’t available. Please try again."); return }
    guard let geocoder = MKReverseGeocodingRequest(location: location) else {
      fail("Couldn’t find a place name. Tap location to try again.")
      return
    }
    let precise = manager.accuracyAuthorization == .fullAccuracy && location.horizontalAccuracy <= 1_000
    manager.delegate = nil
    self.geocoder = geocoder
    lookup = Task { [weak self] in
      let items = try? await geocoder.mapItems
      guard let self, !Task.isCancelled, manager === self.manager else { return }
      let places = (items ?? []).lazy.compactMap { item in
        // The compatibility placemark exposes district and county fields.
        // Formatted address representations expose a city and region.
        let mark = item.placemark
        return CapturePlace.resolved(locality: mark.locality, subLocality: mark.subLocality,
          subAdministrativeArea: mark.subAdministrativeArea, administrativeArea: mark.administrativeArea,
          countryCode: mark.isoCountryCode, precise: precise)
          ?? item.addressRepresentations?.cityName.flatMap {
            CapturePlace.resolved(locality: $0, subLocality: nil, subAdministrativeArea: nil,
              administrativeArea: nil, countryCode: mark.isoCountryCode, precise: false)
          }
      }
      // Use the first resolved result so we never mix fields across addresses.
      guard let place = places.first else { self.fail("Couldn’t find a place name. Tap location to try again."); return }
      let callback = self.completion
      self.cancel()
      callback?(place)
    }
  }
  func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
    guard requesting, manager === self.manager, lookup == nil else { return }
    fail("Your location couldn’t be read. Your writing is still here; try again when you’re ready.")
  }
}
