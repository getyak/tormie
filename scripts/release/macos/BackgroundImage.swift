import Cocoa
guard CommandLine.arguments.count==4 else{exit(2)}
let image=NSImage(size:NSSize(width:680,height:430))
for path in CommandLine.arguments[1...2] {
 guard let data=try? Data(contentsOf:URL(fileURLWithPath:path)),let rep=NSBitmapImageRep(data:data) else{exit(2)}
 rep.size=NSSize(width:680,height:430);image.addRepresentation(rep)
}
guard let data=image.tiffRepresentation else{exit(2)}
try data.write(to:URL(fileURLWithPath:CommandLine.arguments[3]))
