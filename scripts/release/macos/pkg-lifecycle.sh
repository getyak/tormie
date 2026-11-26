# Shared by Apple's Installer scripts and the installed Mac app's uninstaller.
# The Installer supplies the destination volume; the app always uses /.
package_id=com.cubxxw.tormie.mac-app
app_path=/Applications/Tormie.app
launcher_path=$app_path/Contents/MacOS/tormie
requirement='identifier "com.cubxxw.tormie.pi-prototype" and anchor apple generic and certificate leaf[subject.OU] = "6RG2F8YY59" and certificate leaf[field.1.2.840.113635.100.6.1.13] exists'

fail() {
    printf '%s\n' "$1" >&2
    return 1
}

exists() {
    [ -e "$1" ] || [ -L "$1" ]
}

is_tormie_app() {
    [ -d "$1" ] && [ ! -L "$1" ] &&
        /usr/bin/codesign --verify --deep --strict -R "=$requirement" "$1" 2>/dev/null
}

app_build() {
    /usr/libexec/PlistBuddy -c 'Print :CFBundleVersion' "$1/Contents/Info.plist"
}

runtime_value() {
    /usr/bin/plutil -extract "$1" raw -expect string -o - "$2" 2>/dev/null || :
}

check_runtime_migration() {
    installed=$app/Contents/Resources/runtime.json
    incoming=$1
    for config in "$installed" "$incoming"; do
        /usr/bin/plutil -convert xml1 -o - "$config" >/dev/null 2>&1 || return 1
    done
    for key in data service pi codex claude piModelKey sessionNamespace; do
        previous=$(runtime_value "$key" "$installed")
        if [ -n "$previous" ] && [ "$previous" != "$(runtime_value "$key" "$incoming")" ]; then
            fail 'This Tormie app has custom runtime settings. Open the signed app ZIP to transfer them before installing the package.'
            return 1
        fi
    done
}

managed_link() {
    [ -L "$command" ] && [ "$(/usr/bin/readlink "$command")" = "$launcher_path" ]
}

safe_layout() {
    case "$1" in /*) ;; *) fail 'The destination volume is invalid.'; return 1 ;; esac
    root=${1%/}
    app=$root$app_path
    applications=$root/Applications
    local_dir=$root/usr/local
    bin=$local_dir/bin
    command=$bin/tormie
    for dir in "$applications" "$root/usr" "$local_dir" "$bin"; do
        if exists "$dir" && { [ -L "$dir" ] || [ ! -d "$dir" ]; }; then
            fail 'An install directory is not a regular directory.'
            return 1
        fi
    done
    if [ -z "$root" ]; then
        for dir in "$local_dir" "$bin"; do
            if exists "$dir"; then
                case "$(/usr/bin/stat -f '%u:%Lp' "$dir")" in
                    0:7[0145][0145]) ;;
                    *) fail '/usr/local and its bin directory must be protected from unprivileged writes.'; return 1 ;;
                esac
            fi
        done
    fi
}

is_idle() {
    if [ -z "$root" ] && /usr/bin/pgrep -f '^/Applications/Tormie\.app/Contents/MacOS/TormiePiPrototype( |$)' >/dev/null; then
        fail 'Quit Tormie before continuing.'
        return 1
    fi
}

pkg_preinstall() {
    safe_layout "$1" && is_idle || return 1
    if exists "$command" && ! managed_link; then
        fail '/usr/local/bin/tormie is already in use. Move that command before installing Tormie.'
        return 1
    fi
    if exists "$app"; then
        if ! is_tormie_app "$app"; then
            fail 'An app at /Applications/Tormie.app could not be verified. Review it in Finder.'
            return 1
        fi
        installed_build=$(app_build "$app") || return 1
        case "$installed_build" in ''|*[!0-9]*) fail 'The installed Tormie build could not be read.'; return 1 ;; esac
        if [ "$installed_build" -gt "$2" ]; then
            fail 'A newer Tormie build is already installed.'
            return 1
        fi
        check_runtime_migration "$3" || return 1
    fi
}

pkg_postinstall() {
    safe_layout "$1" || return 1
    if ! is_tormie_app "$app" || [ "$(app_build "$app")" != "$2" ] || [ ! -x "$root$launcher_path" ]; then
        fail 'The installed Tormie app or its command could not be verified.'
        return 1
    fi
    managed_link && return 0
    if exists "$command"; then
        fail '/usr/local/bin/tormie changed during installation. The existing command was kept.'
        return 1
    fi
    (umask 022; /bin/mkdir -p "$bin") || return 1
    /bin/ln -s "$launcher_path" "$command"
}

pkg_uninstall() (
    safe_layout "$1" && is_idle && is_tormie_app "$app" || return 1
    had_command=0
    if managed_link; then had_command=1; fi
    stage=$(/usr/bin/mktemp -d "$applications/.tormie-uninstall.XXXXXX") || return 1
    staged=$stage/Tormie.app
    committed=0
    restore() {
        if [ "$committed" = 0 ] && exists "$staged" && ! exists "$app"; then
            if /bin/mv -n "$staged" "$applications/" && ! exists "$staged" &&
                [ "$had_command" = 1 ] && ! exists "$command"; then
                /bin/ln -s "$launcher_path" "$command"
            fi
        fi
        /bin/rmdir "$stage" 2>/dev/null || :
    }
    trap restore EXIT
    trap 'exit 1' HUP INT TERM
    # Keep a verified app recoverable until both canonical paths have been retired.
    /bin/mv "$app" "$staged" && is_tormie_app "$staged" || return 1
    if managed_link; then /bin/rm "$command" || return 1; fi
    committed=1
    /bin/rm -rf "$stage" || return 1
    if [ -z "$root" ] && /usr/sbin/pkgutil --pkg-info "$package_id" >/dev/null 2>&1; then
        /usr/sbin/pkgutil --forget "$package_id" >/dev/null
    fi
)
