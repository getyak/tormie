# Tormie native CLI device sign-in

A terminal can request a scoped credential through a signed-in Tormie Web account. The terminal displays a short, human-readable code. The user enters it in Developer access, reviews the signed-in workspace and exact permissions, then explicitly approves it. Read access is the default. Write access is a separate choice and includes the power to create, edit and delete notes.

The alternative of importing a token works for headless agents that already have an approved secret, so explicit environment credentials continue to take precedence. The CLI uses device sign-in for interactive Mac use. It opens the trusted Developer access URL without including the verification code in that URL.

The CLI generates its own random token and commits to its hash. The short-lived server flow has a second strong polling secret. The browser never receives either. Polling proves both and can recover the same issued grant across an uncertain response. Mac Keychain holds pending and active profiles, never printing bearer material. A profile pins the service origin and the approved workspace. To change the workspace or permission class, explicitly end the current sign-in and approve a new one. API requests enforce scope and identity independently from the profile.

The CLI reports missing, pending, expired or revoked authentication with the next action. A credential nearing expiry produces an advisory on stderr. Status shows the account, grant and expiry without the bearer. Logout cancels an unclaimed flow or revokes and verifies the specific issued grant before clearing local state. Existing app sessions and their credentials remain independent.
