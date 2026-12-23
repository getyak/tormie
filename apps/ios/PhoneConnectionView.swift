import AVFoundation
import CoreImage
import PhotosUI
import SwiftUI
import Vision
import UniformTypeIdentifiers

extension InterfaceLanguage {
  func pair(_ en: String, _ zh: String, _ tw: String, _ ja: String) -> String {
    switch self {
    case .english: en
    case .simplified: zh
    case .traditional: tw
    case .japanese: ja
    }
  }
  var phoneTitle: String { pair("Use a self-hosted server", "连接自托管服务器", "連接自架伺服器", "自分のサーバーに接続") }
}
enum PairStyle {
  static let wash = Color(uiColor: UIColor { $0.userInterfaceStyle == .dark
    ? UIColor(red:0.12,green:0.16,blue:0.14,alpha:1) : UIColor(red:0.94,green:0.96,blue:0.94,alpha:1) })
}
struct PairRule: View {
  var body: some View { Rectangle().fill(liveGreen.opacity(0.16)).frame(height: 1).frame(maxWidth:.infinity) }
}
struct GoogleSignInMark: View {
  var body: some View {
    Canvas { context, size in
      context.scaleBy(x: size.width/24, y: size.height/24)
      let colors = [Color(red:0.918, green:0.263, blue:0.208), Color(red:0.984,green:0.737,blue:0.02),
                    Color(red:0.204,green:0.659,blue:0.325), Color(red:0.259,green:0.522,blue:0.957)]
      for (i, range) in [(206.7,315.0),(153.3,206.8),(37.0,153.4),(-8.0,37.1)].enumerated() {
        var arc = Path()
        arc.addArc(center: CGPoint(x:12,y:12), radius:8.8, startAngle:.degrees(range.0),
                   endAngle:.degrees(range.1), clockwise:false)
        context.stroke(arc, with:.color(colors[i]), lineWidth:4.4)
      }
      context.fill(Path(CGRect(x:12,y:10,width:10.6,height:4.25)), with:.color(colors[3]))
    }
  }
}

// The controls live outside this timeline, in their final positions on the first frame.
struct WelcomeMoment: View {
  @Environment(\.interfaceLanguage) private var language
  @Environment(\.accessibilityReduceMotion) private var reduced
  @Environment(\.accessibilityVoiceOverEnabled) private var spoken
  @State private var began = Date()
  @State private var settled = false
  var body: some View {
    let still = reduced || spoken || settled
    TimelineView(.animation(minimumInterval:1/60, paused:still)) { frame in
      let t = still ? 1.75 : max(0, frame.date.timeIntervalSince(began))
      let lift = min(t/0.43,1)
      let wave = sin(max(0,min(1,(t-0.53)/0.89)) * 2 * Double.pi)
      VStack(spacing: 11) {
        ZStack {
          Flight(time:t).frame(maxWidth:355).frame(height:188)
          Ellipse().fill(.brown.opacity(0.15)).frame(width:92,height:7).blur(radius:4).offset(y:87)
          TormieCompanion(state:.wave, size:171)
            .rotationEffect(.degrees(-7 * pow(1-lift,3) + 3.7 * wave),anchor:.bottom)
            .offset(y:14 * pow(1-lift,3) - 6 * sin(lift * Double.pi) - 3 * abs(wave))
        }.accessibilityHidden(true)
        Text("Tormie").font(.system(size:40,weight:.bold)).tracking(-1.7).foregroundStyle(liveInk)
          .offset(y:10 * pow(1-lift,3)).accessibilityAddTraits(.isHeader)
        let parts = language.text(.authMobile).split(separator:"\n")
        HStack(spacing:language == .english ? 4 : 0) {
          ForEach(parts.indices, id:\.self) { i in
            let k = min(1,max(0,(t-0.29-Double(i)*0.17)/0.38))
            Text(String(parts[i])).opacity(k).offset(y:6 * pow(1-k,2))
          }
        }.font(.body).foregroundStyle(.secondary).multilineTextAlignment(.center)
          .accessibilityElement(children:.combine)
      }
    }.task {
      guard !still else { return }
      try? await Task.sleep(for:.milliseconds(1750))
      settled = true
    }
  }
}
private struct Flight: View {
  let time: Double
  var body: some View {
    Canvas { ctx, size in
      ctx.scaleBy(x:size.width/342, y:size.height/188)
      var trail = Path()
      trail.move(to:CGPoint(x:-28,y:114))
      trail.addCurve(to:CGPoint(x:80,y:68),control1:CGPoint(x:23,y:96),control2:CGPoint(x:100,y:120))
      trail.addCurve(to:CGPoint(x:66,y:93),control1:CGPoint(x:65,y:32),control2:CGPoint(x:29,y:63))
      trail.addCurve(to:CGPoint(x:307,y:37),control1:CGPoint(x:123,y:151),control2:CGPoint(x:262,y:111))
      let t = min(1,max(0,(time-0.18)/1.14))
      let k = CGFloat(1 - pow(1-t, 1.6))
      let trace = trail.trimmedPath(from:0,to:k)
      ctx.stroke(trace,with:.color(liveGreen.opacity(0.37)),style:StrokeStyle(lineWidth:1.25,lineCap:.round,dash:[2,6]))
      if let end = trace.currentPoint, k > 0.001 {
        let prev = trail.trimmedPath(from:0,to:k-0.001).currentPoint ?? end
        ctx.drawLayer { layer in
          layer.translateBy(x:end.x,y:end.y)
          layer.rotate(by:.radians(atan2(end.y-prev.y,end.x-prev.x) + 0.3))
          var plane = Path()
          plane.move(to:.init(x:-11,y:-10))
          for (x,y) in [(30,0),(-9,11),(-4,1),(-11,-10)] { plane.addLine(to:.init(x:x,y:y)) }
          layer.fill(plane,with:.color(Color(red:0.97,green:0.94,blue:0.83)))
          plane.move(to:.init(x:-4,y:1)); plane.addLine(to:.init(x:30,y:0))
          layer.stroke(plane,with:.color(liveGreen),lineWidth:1.25)
        }
      }
      for (n,pt) in [CGPoint(x:83,y:115),CGPoint(x:249,y:52),CGPoint(x:110,y:27),CGPoint(x:262,y:116)].enumerated() {
        let z = min(1,max(0,(time-0.56-0.16*Double(n))/0.5))
        let r = (n<2 ? 17.0 : 11.0) * (z+0.45*sin(z*Double.pi))
        var shape = ctx.resolve(Image(systemName:"sparkle"))
        shape.shading = .color(n<2 ? Color.orange.opacity(0.77) : liveGreen.opacity(0.55))
        ctx.draw(shape,in:CGRect(x:pt.x-r/2,y:pt.y-r/2,width:r,height:r))
      }
    }
  }
}

struct PhoneConnectionView: View {
  @Environment(\.interfaceLanguage) private var language
  @Bindable var store: WorkspaceStore
  @State private var server = ""
  @State private var code = ""
  @State private var scanning = false
  @State private var problem: String?
  @State private var picture: PhotosPickerItem?
  @State private var attempt: Task<Void,Never>?
  @State private var connecting = false
  @FocusState private var field: Field?
  private enum Field { case server, code }
  private var serverLabel: String { language.pair("Server name","服务器名称","伺服器名稱","サーバー名") }
  private var codeLabel: String { language.pair("Verification code","验证码","驗證碼","確認コード") }
  private var cameraHint: String { language.pair("Choose a QR image or enter the details below.","可选择二维码图片，或在下方手动输入。","可選擇圖片，或在下方手動輸入。","画像を選択するか手動で入力してください。") }
  var body: some View {
    ScrollView {
      VStack(alignment:.leading,spacing:0) {
        Text(language.phoneTitle).font(.title.bold()).accessibilityAddTraits(.isHeader)
        Text(language.pair("Scan the code shown on your server.","请扫描自己服务器上的登录码。","掃描自己伺服器上的登入碼。","サーバーのコードを読み取ります。"))
          .font(.subheadline).foregroundStyle(.secondary).padding(.top,9)
        scanner.padding(.top,23)
        if let problem { Text(problem).font(.subheadline).foregroundStyle(.red).padding(.top,10).accessibilityIdentifier("phone-error") }
        HStack(spacing:16) {
          PairRule()
          Text(language.pair("or enter manually","或手动输入","或手動輸入","または手動で入力")).font(.footnote).foregroundStyle(.secondary).fixedSize()
          PairRule()
        }.padding(.vertical,22)
        VStack(alignment:.leading,spacing:10) {
          Text(serverLabel).font(.subheadline.weight(.semibold))
          TextField("notes.example.com",text:$server).keyboardType(.URL).textContentType(.URL)
            .autocorrectionDisabled().textInputAutocapitalization(.never).focused($field,equals:.server)
            .submitLabel(.next).onSubmit { field = .code }.accessibilityLabel(serverLabel)
            .modifier(PhoneField()).accessibilityIdentifier("phone-server")
          Text(codeLabel).font(.subheadline.weight(.semibold)).padding(.top,7)
          TextField(language.pair("6 digits","输入 6 位数字","輸入 6 位數字","6 桁の数字"),text:$code)
            .keyboardType(.numberPad).textContentType(.oneTimeCode).focused($field,equals:.code)
            .onChange(of: code) { _,value in code = String(value.filter { $0.isASCII && $0.isNumber }.prefix(6)) }
            .onSubmit { manual() }.accessibilityLabel(codeLabel).modifier(PhoneField()).accessibilityIdentifier("phone-code")
        }.disabled(connecting)
        let ready = !server.isEmpty && code.count == 6
        Button(action:manual) {
          HStack {
            if connecting { ProgressView().tint(.white) }
            Text(connecting ? language.pair("Connecting…","连接中…","連線中…","接続中…") : language.pair("Connect","连接","連線","接続"))
          }.font(.body.weight(.semibold)).frame(maxWidth:.infinity,minHeight:53)
            .foregroundStyle(ready || connecting ? Color(.systemBackground) : Color.secondary)
            .background(liveGreen.opacity(ready || connecting ? 1 : 0.13),in:RoundedRectangle(cornerRadius:15))
        }.disabled(!ready || connecting).padding(.top,20).accessibilityIdentifier("phone-connect")
        HStack(spacing:6) {
          Text(language.pair("No server yet?","还没部署？","還沒部署？","未設定ですか？")).foregroundStyle(.secondary)
          Link(destination:URL(string:"https://tormie.com/support/#getting-started")!) {
            Text(language.pair("Setup guide","查看上手指南","查看入門指南","設定ガイド") + " ↗")
          }.fontWeight(.semibold)
        }.font(.subheadline).frame(maxWidth:.infinity,minHeight:48).padding(.top,10)
      }.padding(.horizontal,25).padding(.vertical,18).frame(maxWidth:460).frame(maxWidth:.infinity)
    }.scrollDismissesKeyboard(.interactively).toolbar(.visible,for:.navigationBar)
      .navigationBarTitleDisplayMode(.inline)
      .onChange(of:field) { _,value in if value != nil { scanning = false } }
      .onDisappear { scanning = false; if store.session == nil { attempt?.cancel() }; code = "" }
      .task(id:picture) {
        guard let picture else { return }
        defer { self.picture = nil }
        scanning = false
        guard let data = try? await picture.loadTransferable(type:Data.self), !Task.isCancelled,
          let text = await Self.decodePhoto(data), !Task.isCancelled else { problem = cameraHint; return }
        consume(text)
      }
  }
  nonisolated static func decodePhoto(_ data:Data) async -> String? {
    guard data.count <= 32_000_000 else { return nil }
    let detector = VNDetectBarcodesRequest()
    detector.symbologies = [.qr]
    try? VNImageRequestHandler(data:data, options:[:]).perform([detector])
    guard detector.results?.count == 1 else { return nil }
    return detector.results?.first?.payloadStringValue
  }
  private var scanner: some View {
    ZStack(alignment:.bottomTrailing) {
      if scanning {
        PhoneCamera { value in
          guard scanning else { return }
          scanning = false
          if let value { consume(value) } else { problem = cameraHint }
        }
        Button { scanning = false } label: {
          Image(systemName:"xmark.circle.fill").font(.title2).foregroundStyle(.white).frame(width:48,height:48)
        }.accessibilityLabel(language.text(.authCancel))
      } else {
        Button {
          field = nil
          problem = nil
          scanning = true
        } label: {
          ZStack {
            PairStyle.wash
            Ellipse().fill(liveGreen.opacity(0.055)).scaleEffect(x:1.6,y:1.3).offset(x:-130,y:102).allowsHitTesting(false)
            Ellipse().fill(liveGreen.opacity(0.06)).scaleEffect(x:1.5,y:1.3).offset(x:132,y:112).allowsHitTesting(false)
            VStack(spacing:13) {
              ZStack {
                Image(systemName:"viewfinder").font(.system(size:72,weight:.light))
                Image(systemName:"qrcode").font(.system(size:41)).rotationEffect(.degrees(-8))
                  .padding(4).background(Color(.systemBackground),in:RoundedRectangle(cornerRadius:7).rotation(.degrees(-8)))
                Image(systemName:"sparkle").foregroundStyle(.orange).offset(x:-51,y:1)
                Image(systemName:"sparkle").font(.caption).offset(x:49,y:-22)
              }.accessibilityHidden(true)
              Text(language.pair("Scan code","扫码连接","掃碼連線","コードをスキャン")).font(.body.weight(.semibold))
            }.foregroundStyle(liveGreen)
          }
        }.contentShape(Rectangle()).buttonStyle(.plain).accessibilityIdentifier("phone-scan")
        HStack {
          PasteButton(supportedContentTypes:[.image]) { items in
            _ = items.first?.loadDataRepresentation(forTypeIdentifier:UTType.image.identifier) { data,_ in
              Task { @MainActor in
                guard let data, let text = await Self.decodePhoto(data) else { problem = cameraHint; return }
                consume(text)
              }
            }
          }.labelStyle(.iconOnly).buttonBorderShape(.circle).tint(liveGreen)
            .accessibilityLabel(language.pair("Paste QR image","粘贴二维码","貼上二維碼","コード画像を貼り付け"))
            .padding(.leading,12).padding(.bottom,6)
          Spacer()
          PhotosPicker(selection:$picture,matching:.images) {
          Image(systemName:"photo").frame(width:52,height:52)
        }.accessibilityLabel(language.pair("Choose a code from Photos","从相册选择二维码","從相簿選擇二維碼","写真から選択")).accessibilityIdentifier("phone-photo")
        }
      }
    }.frame(height:169).clipShape(RoundedRectangle(cornerRadius:25)).contentShape(Rectangle()).disabled(connecting)
  }
  private func consume(_ text:String) {
    guard let item = try? PhoneInvitation.scan(text) else {
      problem = language.pair("Scan a Tormie login code.","请使用 Tormie 登录二维码。","請使用 Tormie 登入碼。","Tormie のコードを使用してください。")
      return
    }
    server = String(item.origin.absoluteString.dropFirst(8))
    code = ""
    connect(item)
  }
  private func manual() {
    guard let item = try? PhoneInvitation(server:server,code:code) else {
      problem = language.pair("Enter a server name without a path.","请填写服务器名称，可包含端口号。","請填寫伺服器名稱，可包含連接埠。","サーバー名を入力してください。")
      return
    }
    connect(item)
  }
  private func connect(_ item:PhoneInvitation) {
    guard !connecting, store.session == nil else { return }
    problem = nil
    connecting = true
    field = nil
    scanning = false
    attempt = Task {
      defer { connecting = false }
      do { try await store.connectPhone(item) }
      catch is CancellationError { return }
      catch {
        guard !Task.isCancelled else { return }
        if let failure = error as? ServiceRequestError, failure.code == "invalid_phone_code" {
          code = ""
          problem = language.pair("Get a new code on your server.","验证码无效或已过期，请在服务器上重新生成。","請在伺服器重新產生驗證碼。","確認コードを再発行してください。")
        } else if error is PhoneConnectionError {
          problem = language.pair("Update the server to support iPhone login.","请更新服务器以支持手机登录。","請更新伺服器以支援手機登入。","サーバーを更新してください。")
        } else {
          problem = language.pair("Check Wi-Fi and server trust. For a new Mac, scan its code.","请检查 Wi-Fi 和本地网络权限。首次连接 Mac 时，请扫码或粘贴完整服务器名称。","請檢查 Wi-Fi 和本機網路權限，首次連接 Mac 請掃碼。","Wi-Fi を確認し、初回は Mac のコードをスキャンしてください。")
        }
      }
    }
  }
}
private struct PhoneField: ViewModifier {
  func body(content: Content) -> some View {
    content.padding(.horizontal,14).frame(minHeight:50)
      .overlay(RoundedRectangle(cornerRadius:13).stroke(Color.secondary.opacity(0.35),lineWidth:1))
  }
}

private final class PhoneCameraSurface: UIView {
  override class var layerClass: AnyClass { AVCaptureVideoPreviewLayer.self }
}
private struct PhoneCamera: UIViewRepresentable {
  var found: (String?) -> Void
  func makeCoordinator() -> Reader { Reader(found) }
  func makeUIView(context:Context) -> UIView {
    let surface = PhoneCameraSurface()
    let preview = surface.layer as! AVCaptureVideoPreviewLayer
    preview.videoGravity = .resizeAspectFill
    preview.session = context.coordinator.session
    context.coordinator.start()
    return surface
  }
  func updateUIView(_ view:UIView,context:Context) {}
  static func dismantleUIView(_ view:UIView,coordinator:Reader) { coordinator.stop() }
  final class Reader:NSObject, AVCaptureMetadataOutputObjectsDelegate, @unchecked Sendable {
    let session = AVCaptureSession()
    private let queue = DispatchQueue(label:"tormie.phone.camera")
    private var stopped = false
    private let found: (String?) -> Void
    init(_ found:@escaping (String?) -> Void) { self.found = found }
    func start() {
      AVCaptureDevice.requestAccess(for:.video) { [weak self] allowed in
        guard let self else { return }
        self.queue.async {
          guard !self.stopped else { return }
          guard allowed, let camera = AVCaptureDevice.default(for:.video),
            let input = try? AVCaptureDeviceInput(device:camera), self.session.canAddInput(input)
          else { self.finish(nil); return }
          self.session.addInput(input)
          let output = AVCaptureMetadataOutput()
          guard self.session.canAddOutput(output) else { self.finish(nil); return }
          self.session.addOutput(output)
          output.setMetadataObjectsDelegate(self,queue:self.queue)
          guard output.availableMetadataObjectTypes.contains(.qr) else { self.finish(nil); return }
          output.metadataObjectTypes = [.qr]
          self.session.startRunning()
        }
      }
    }
    func metadataOutput(_ output:AVCaptureMetadataOutput,didOutput objects:[AVMetadataObject],from connection:AVCaptureConnection) {
      if let code = (objects.first as? AVMetadataMachineReadableCodeObject)?.stringValue { finish(code) }
    }
    private func finish(_ text:String?) {
      guard !stopped else { return }
      stopped = true
      session.stopRunning()
      DispatchQueue.main.async { self.found(text) }
    }
    func stop() { queue.async { self.stopped = true; self.session.stopRunning() } }
  }
}
