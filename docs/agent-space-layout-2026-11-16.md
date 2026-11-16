# iPhone Agent Space layout and loading

The owner reported a cropped roster, a large blank region and an “Opening space…” state in a TestFlight screenshot. Latest main was refreshed before implementation. A normal-size synthetic Simulator run on main reached the loaded state and showed the complete roster; this does not reproduce the original device's transient layout or network state.

## Changes

A single Agent now has one identity header. Multiple owned Agents use compact horizontal entries at the top of the same vertical scroller as the details. The roster belongs to the explicit page layout instead of a top safe-area inset; the asynchronous UIKit ancestor/inset mutation has been removed. Names and availability retain Dynamic Type and explicit inspection. The presented Space and editor explicitly inherit the parent text size; accessibility sizes stack the overview cards. Continue still deliberately selects the responder, preserving the mounted conversation and draft.

The selected Space becomes usable when its own acknowledged document arrives. Directory and task fetches remain sequential, but their failure cannot discard that document or keep the page disabled. Errors retain an enabled retry. Cancellation clears the opening flag for the same request; a retired activation or refresh cannot clear a newer request's state. Document reads cannot roll back an acknowledged save, while auxiliary refreshes continue after a document save. Account, source and draft boundaries are unchanged.

## Verification

Tracking: GET-577. Native checks cover a single-Agent layout, a multiple-Agent roster at accessibility size, editor/reader return, partial-load failure, delayed directory loading, cancellation and retry. Focused Simulator evidence confirmed the normal single-Agent layout and the complete multi-Agent roster. An earlier test passed AX checks despite a visibly cropped roster and was rejected after screenshot inspection. The corrected shared vertical scroller removes that crop. Full accessibility-size and overlapping-document regression checks are being rerun after independent review. The earlier localhost model suite passed 30 checks, including auxiliary 503s, delayed requests, cancellation, explicit saves and stale activity snapshots. Complete latest-head CI and distribution status are recorded separately. Synthetic localhost evidence does not establish physical-device or TestFlight delivery.
