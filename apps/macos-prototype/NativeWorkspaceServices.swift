import Cocoa
import CoreLocation
import UserNotifications

final class NativeWorkspaceServices: NSObject, CLLocationManagerDelegate, UNUserNotificationCenterDelegate {
    private let manager=CLLocationManager()
    private let center=UNUserNotificationCenter.current()
    private let currentWorkspace: () -> String
    private let openRecord: ([String: Any]) -> Void
    private var locationCompletion: (([String: Any]) -> Void)?
    private var locationCurrent: (() -> Bool)?
    private var locationTimeout: DispatchWorkItem?
    private var locationStartedAt=Date.distantPast
    private var requestedFix=false
    private var shouldResolvePlace=false
    private var locationGeocoder: CLGeocoder?
    init(currentWorkspace: @escaping () -> String, openRecord: @escaping ([String: Any]) -> Void) {
        self.currentWorkspace=currentWorkspace;self.openRecord=openRecord
        super.init();manager.delegate=self;center.delegate=self
    }
    private func finishLocation(_ value: [String: Any]) {
        manager.stopUpdatingLocation();locationTimeout?.cancel();locationTimeout=nil
        let completion=locationCompletion,valid=locationCurrent?() == true
        let geocoder=locationGeocoder
        locationCompletion=nil;locationCurrent=nil;locationGeocoder=nil;requestedFix=false
        geocoder?.cancelGeocode()
        completion?(valid ? value : ["cancelled":true])
    }
    func location(resolvePlace: Bool = false, isCurrent: @escaping () -> Bool, completion: @escaping ([String: Any]) -> Void) {
        if locationCompletion != nil { finishLocation(["cancelled":true]) }
        locationCompletion=completion;locationCurrent=isCurrent;locationStartedAt=Date();shouldResolvePlace=resolvePlace
        guard CLLocationManager.locationServicesEnabled() else { finishLocation(["error":"Location services are unavailable. Your draft is kept."]);return }
        let timeout=DispatchWorkItem { [weak self] in self?.finishLocation(["error":"Location did not arrive. Your draft is kept."]) }
        locationTimeout=timeout;DispatchQueue.main.asyncAfter(deadline:.now()+20,execute:timeout)
        if manager.authorizationStatus == .notDetermined { manager.requestWhenInUseAuthorization() } else { requestAuthorizedLocation() }
    }
    private func requestAuthorizedLocation() {
        guard locationCompletion != nil else { return }
        switch manager.authorizationStatus {
        case .authorizedAlways,.authorizedWhenInUse:
            guard !requestedFix else { return }
            requestedFix=true
            manager.desiredAccuracy=kCLLocationAccuracyHundredMeters
            manager.requestLocation()
        case .denied,.restricted:finishLocation(["error":"Location access was not allowed. Your draft is kept."])
        default:break
        }
    }
    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) { requestAuthorizedLocation() }
    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard locationCompletion != nil,locationGeocoder == nil else { return }
        guard let last=locations.last(where:{
            $0.horizontalAccuracy.isFinite && $0.horizontalAccuracy>=0 &&
                CLLocationCoordinate2DIsValid($0.coordinate) && abs($0.timestamp.timeIntervalSinceNow)<120 &&
                (shouldResolvePlace || $0.timestamp>=locationStartedAt.addingTimeInterval(-5))
        }) else {
            finishLocation(["error":"A recent location could not be read."])
            return
        }
        let precise=manager.accuracyAuthorization == .fullAccuracy
        let fix: [String: Any] = [
            "latitude":last.coordinate.latitude,"longitude":last.coordinate.longitude,
            "accuracy":last.horizontalAccuracy,"timestamp":last.timestamp.timeIntervalSince1970*1000,
            "precision":precise ? "full":"reduced"
        ]
        guard shouldResolvePlace else { finishLocation(fix);return }
        let geocoder=CLGeocoder()
        locationGeocoder=geocoder
        locationTimeout?.cancel()
        let timeout=DispatchWorkItem { [weak self] in self?.finishLocation(fix) }
        locationTimeout=timeout
        DispatchQueue.main.asyncAfter(deadline:.now()+4,execute:timeout)
        geocoder.reverseGeocodeLocation(last) { [weak self] places,_ in
            guard let self=self,self.locationGeocoder === geocoder else { return }
            guard let mark=places?.first,let city=mark.locality ?? mark.administrativeArea else {
                self.finishLocation(fix);return
            }
            var place=["city":city]
            if precise,last.horizontalAccuracy<=1_000,let district=mark.subLocality,district != city {
                place["district"]=district
            }
            var result=fix
            result["place"]=place
            self.finishLocation(result)
        }
    }
    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        guard locationCompletion != nil,locationGeocoder == nil else { return }
        finishLocation(["error":"Location could not be read. Your draft is kept."])
    }
    private func reminderID(_ id:String,workspace:String)->String { "tormie."+workspace+"."+id }
    func schedule(_ body:[String:Any],workspace:String,isCurrent:@escaping()->Bool,completion:@escaping([String:Any])->Void) {
        guard let id=body["reminderId"] as? String,UUID(uuidString:id) != nil,
              let recordID=body["recordID"] as? String,UUID(uuidString:recordID) != nil,
              let version=body["version"] as? Int,version>0,let at=body["at"] as? String else { completion(["error":"Choose a record version and reminder time."]);return }
        let formatter=ISO8601DateFormatter();formatter.formatOptions=[.withInternetDateTime,.withFractionalSeconds]
        guard let date=formatter.date(from:at) ?? ISO8601DateFormatter().date(from:at),date>Date() else { completion(["error":"Choose a future reminder time."]);return }
        let authorize: (@escaping (Bool)->Void)->Void = { callback in
            self.center.getNotificationSettings { settings in
                DispatchQueue.main.async {
                    guard isCurrent() else { callback(false);return }
                    if settings.authorizationStatus == .notDetermined && body["requestPermission"] as? Bool == true {
                        self.center.requestAuthorization(options:[.alert,.sound]) { allowed,_ in callback(allowed) }
                    } else { callback(settings.authorizationStatus == .authorized || settings.authorizationStatus == .provisional) }
                }
            }
        }
        authorize { [weak self] allowed in
            DispatchQueue.main.async {
                guard let self=self,isCurrent() else { completion(["cancelled":true]);return }
                guard allowed else { completion(["error":"Notifications were not allowed. Your record is kept."]);return }
                let content=UNMutableNotificationContent();content.title="Tormie reminder";content.body="You have a saved reminder."
                content.userInfo=["workspaceKey":workspace,"record_id":recordID,"version":version]
                if body["sound"] as? Bool == true { content.sound = .default }
                let identifier=self.reminderID(id,workspace:workspace)
                self.center.add(UNNotificationRequest(identifier:identifier,content:content,trigger:UNTimeIntervalNotificationTrigger(timeInterval:max(1,date.timeIntervalSinceNow),repeats:false))) { error in
                    DispatchQueue.main.async {
                        guard isCurrent() else { self.center.removePendingNotificationRequests(withIdentifiers:[identifier]);completion(["cancelled":true]);return }
                        completion(error == nil ? ["ok":true] : ["error":"The reminder could not be scheduled. Try again."])
                    }
                }
            }
        }
    }
    func cancelReminder(_ id:String,workspace:String) {
        let identifier=reminderID(id,workspace:workspace);center.removePendingNotificationRequests(withIdentifiers:[identifier]);center.removeDeliveredNotifications(withIdentifiers:[identifier])
    }
    func invalidate(workspace:String) {
        if locationCompletion != nil { finishLocation(["cancelled":true]) }
        let prefix="tormie."+workspace+"."
        center.getPendingNotificationRequests { [weak self] values in self?.center.removePendingNotificationRequests(withIdentifiers:values.map(\.identifier).filter{$0.hasPrefix(prefix)}) }
        center.getDeliveredNotifications { [weak self] values in self?.center.removeDeliveredNotifications(withIdentifiers:values.map{$0.request.identifier}.filter{$0.hasPrefix(prefix)}) }
    }
    func userNotificationCenter(_ center:UNUserNotificationCenter,willPresent notification:UNNotification,withCompletionHandler completionHandler:@escaping(UNNotificationPresentationOptions)->Void) {
        completionHandler(notification.request.content.userInfo["workspaceKey"] as? String == currentWorkspace() ? [.banner] : [])
    }
    func userNotificationCenter(_ center:UNUserNotificationCenter,didReceive response:UNNotificationResponse,withCompletionHandler completionHandler:@escaping()->Void) {
        let info=response.notification.request.content.userInfo
        DispatchQueue.main.async { [weak self] in
            if let self=self,info["workspaceKey"] as? String == self.currentWorkspace(),let id=info["record_id"] as? String,let version=info["version"] as? Int { self.openRecord(["record_id":id,"version":version]) }
            completionHandler()
        }
    }
}
