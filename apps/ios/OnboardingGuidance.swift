import SwiftUI

enum OnboardingCaptureAction {case text,voice,photo}
struct OnboardingGuidance:View {
 @Bindable var model:ConversationOnboardingModel
 var connectionsAvailable:Bool
 var onCapture:(OnboardingCaptureAction)->Void
 var onConnections:()->Void
 var body:some View {
  if model.isActive,let progress=model.progress {
   VStack(alignment:.leading,spacing:14) {
    HStack(spacing:8){TormieMark(size:24);Text("Tormie · Getting started").font(.caption.weight(.medium)).foregroundStyle(.secondary)}
    Text(copy(progress)).font(.body).fixedSize(horizontal:false,vertical:true)
    switch progress.step {
    case .welcome,.record:
     ViewThatFits(in:.horizontal){captureButtons;VStack(alignment:.leading,spacing:4){captureButton("Write",symbol:"keyboard",action:.text);captureButton("Voice",symbol:"mic",action:.voice);captureButton("Photo",symbol:"photo",action:.photo)}}
     Text("Chat is separate. Choose Save in the record sheet to keep an original.").font(.footnote).foregroundStyle(.secondary)
    case .connections:
     if connectionsAvailable {Button("Connect a remote service",systemImage:"link",action:onConnections).frame(minHeight:44).accessibilityIdentifier("onboarding-connect")}
     Button("Continue"){Task{_=await model.advance(.finish)}}.frame(minHeight:44)
    case .finish:
     Button("See your records",systemImage:"rectangle.stack"){Task{if await model.finish(skipped:false){model.choosePage(0)}}}.frame(minHeight:44).accessibilityIdentifier("onboarding-records")
     Button("Keep chatting"){Task{_=await model.finish(skipped:false)}}.frame(minHeight:44).accessibilityIdentifier("onboarding-chat")
    }
    if let error=model.error{Text(error).font(.footnote).foregroundStyle(.secondary);Button("Retry guide update"){Task{await model.retry()}}.frame(minHeight:44)}
    Button("Skip for now"){Task{_=await model.finish(skipped:true)}}.font(.footnote).foregroundStyle(.secondary).frame(minHeight:44).accessibilityIdentifier("onboarding-skip")
   }.padding(18).frame(maxWidth:.infinity,alignment:.leading).background(liveSurface,in:RoundedRectangle(cornerRadius:20)).disabled(model.busy).accessibilityIdentifier("onboarding-guide")
  }
 }
 private var captureButtons:some View {HStack(spacing:16){captureButton("Write",symbol:"keyboard",action:.text);captureButton("Voice",symbol:"mic",action:.voice);captureButton("Photo",symbol:"photo",action:.photo)}}
 private func captureButton(_ title:String,symbol:String,action:OnboardingCaptureAction)->some View {
  Button(title,systemImage:symbol){Task{if await model.advance(.record){onCapture(action)}}}.font(.subheadline.weight(.medium)).frame(minHeight:44)
 }
 private func copy(_ progress:OnboardingProgress)->String {
  switch progress.step {
  case .welcome:return "Hi, I’m Tormie. Leave a thought, a voice recording or a photo here. We can return to it together."
  case .record:return "What would you like to keep? Your original stays in Records. You can also ask me a question below."
  case .connections:return connectionsAvailable ? "Your first record is saved. If you use a remote service, you can connect it here and review what it can do. This is optional.":"Your first record is saved. You can keep talking here or return to your originals."
  case .finish:return "You’re ready. Your originals live in Records; this conversation is here whenever you want to return."
  }
 }
}
