# iPhone Agent Space layout and loading

The owner reported a cropped roster, a large blank region and an “Opening space…” state in a TestFlight screenshot. Latest main was refreshed before implementation. A normal-size synthetic Simulator run on main reached the loaded state and showed the complete roster; this does not reproduce the original device's transient layout or network state.

## Changes

A single Agent now has one identity header. Multiple owned Agents use compact horizontal entries above the detail scroller. The roster belongs to the explicit page layout instead of a top safe-area inset; the asynchronous UIKit ancestor/inset mutation has been removed. Names and availability retain Dynamic Type and explicit inspection. Continue still deliberately selects the responder, preserving the mounted conversation and draft.

The selected Space becomes usable when its own acknowledged document arrives. Directory and task fetches remain sequential, but their failure cannot discard that document or keep the page disabled. Errors retain an enabled retry. Cancellation clears the opening flag for the same activation; a retired activation cannot clear a newer activation's state. Account, source and draft boundaries are unchanged.

## Verification

Tracking: GET-577. Native checks cover a single-Agent layout, a multiple-Agent roster at accessibility size, editor/reader return, partial-load failure, delayed directory loading, cancellation and retry. The focused production-view Simulator run passed both cases (normal single-Agent entry and multiple-Agent accessibility navigation/profile inspection). The live localhost model suite passed 30 checks, including auxiliary 503s, delayed requests, cancellation, explicit saves and stale activity snapshots. Complete latest-head CI and distribution status are recorded separately. Synthetic localhost evidence does not establish physical-device or TestFlight delivery.
