# Continuous reading runtime regression

Run against an already booted disposable Simulator, with a new evidence directory outside Git:

```sh
python3 apps/ios/Tests/ReadingPerformance/run.py --device <UDID> --output /tmp/tormie-reading-unique-run
python3 -m unittest discover -s apps/ios/Tests/ReadingPerformance -p test_runner.py
```

The optimized temporary app uses actual AccountWorkspace, record rows, conversation/composer and native List/pager components. It creates only generated multi-day Unicode records at 60, 5,000 and 15,000 records. It has no session, service, model or ASR calls. Source counters, the record-merge access change and programmatic page/expansion commands exist only in copied test sources. It never synthesizes input events, changes phone settings, starts/erases Simulators or installs over a product bundle. Its unique app is removed after retaining results, even on a failing check.

The runner records source hashes and fails if any of eighteen page selections calculates 100 or more card bodies. Thirty-three continuity checks cover drafts, long expansion, page return, prepend, pending-section enqueue/acknowledgement, connection-status appearance/removal final-page footer removal and a thirty-one-record prepend that recycles the old anchor cell. Required checks cannot be omitted silently. Geometry observations retain synthetic record IDs and aggregate positions only. Each evidence directory is exclusive; failed runs remain available.

These checks exercise real native components and layout with programmatic state changes. They do not establish physical finger feel, frame delivery, keyboard/IME correctness, VoiceOver speech or real-device memory pressure. The existing optional interaction UI suite covers delivered gestures separately; physical-device acceptance and distribution remain distinct.
