#!/bin/sh
set -eu
cd "$(dirname "$0")"
TORMIE_SYSTEM_SDK="$(xcrun --sdk iphonesimulator --show-sdk-path)"
TORMIE_SYSTEM_ARCH="${TORMIE_SIMULATOR_ARCH:-$(uname -m)}"
case "$TORMIE_SYSTEM_ARCH" in arm64|x86_64) ;; *) exit 1 ;; esac
# Use the same source membership as XcodeGen. A partial list can silently
# miss new account stores or exclude SwiftUI helpers used by a system sheet.
# Type checking only. No app build, signing, audio, Simulator or service launch.
/usr/bin/ruby -ryaml - "$TORMIE_SYSTEM_SDK" "$TORMIE_SYSTEM_ARCH" <<'RUBY'
sdk, arch = ARGV
targets = YAML.safe_load(File.read('project.yml')).fetch('targets')
%w[Tormie TormieWidgets TormieShare].each do |name|
  target = targets.fetch(name)
  sources = target.fetch('sources').map { |entry| entry.fetch('path') }.grep(/\.swift\z/)
  abort "No Swift sources for #{name}" if sources.empty?
  args = ['xcrun', '--sdk', 'iphonesimulator', 'swiftc', '-typecheck', '-parse-as-library',
          '-target', "#{arch}-apple-ios26.0-simulator", '-sdk', sdk, '-module-name', name]
  args << '-application-extension' if target.fetch('type') == 'app-extension'
  target.dig('settings', 'base', 'SWIFT_ACTIVE_COMPILATION_CONDITIONS').to_s.split.each do |condition|
    args.concat(['-D', condition])
  end
  abort "Type check failed for #{name}" unless system(*args, *sources)
end
RUBY
printf 'System app layer, widgets/Live Activity and Share extension types passed.\n'
