#!/bin/sh
set -eu
cd "$(dirname "$0")"
TORMIE_SYSTEM_TEST_OUT="${1:-build/system-capture-tests}"
mkdir -p "$(dirname "$TORMIE_SYSTEM_TEST_OUT")"
xcrun swiftc SystemCaptureCore.swift Tests/SystemCaptureTests.swift -o "$TORMIE_SYSTEM_TEST_OUT"
"$TORMIE_SYSTEM_TEST_OUT"

xcrun swiftc SystemCaptureCore.swift SystemRecordingCore.swift Tests/SystemRecordingTests.swift -o "${TORMIE_SYSTEM_TEST_OUT}-recording"
"${TORMIE_SYSTEM_TEST_OUT}-recording"

xcrun swiftc SystemCaptureCore.swift AgentGlance.swift Tests/AgentGlanceTests.swift -o "${TORMIE_SYSTEM_TEST_OUT}-updates"
"${TORMIE_SYSTEM_TEST_OUT}-updates"

xcrun swiftc SystemCaptureCore.swift RecordReminderCore.swift Tests/RecordReminderTests.swift -o "${TORMIE_SYSTEM_TEST_OUT}-reminders"
"${TORMIE_SYSTEM_TEST_OUT}-reminders"

xcrun swiftc InterfaceLanguage.swift InterfaceCatalog.swift NativeCaptureCore.swift LiveCaptionCore.swift LiveCore.swift ChatMedia.swift ServiceClient.swift Tests/SystemCaptureServiceTests.swift -o "${TORMIE_SYSTEM_TEST_OUT}-service"
"${TORMIE_SYSTEM_TEST_OUT}-service"
