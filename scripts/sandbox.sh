#!/bin/sh
# One nabic build (or nabi fmt, or one nabils session) of untrusted
# source, on Linux: PLAY_WRAP=scripts/sandbox.sh.
#
#   sandbox.sh <toolchain>/bin/nabic|nabi|nabils <args..>  (run in the job directory)
#   sandbox.sh --kill   (a no-op: --die-with-parent ends the sandbox with it)
#   sandbox.sh --check  (bwrap and prlimit are there and bwrap can run;
#                        with a user manager, systemd-run can make a scope)
#
# nabic can read any file it can reach at compile time (include_bytes!,
# #[path], WIT) and put it in the module it writes, so it sees only the
# job directory (writable), its toolchain, the prebuilt packages
# (PLAY_DEPS, when set) and /usr (read-only), a fresh
# /proc and a /dev with only null: no /etc, no home directories, no
# network, no other processes. Limits: 16 GiB of address space (nabic
# reserves a 1 GiB stack and its codegen threads), 60 s of CPU, 64 MiB
# per file written; the server's PLAY_TIMEOUT kills it before that.
#
# Real memory and the process count need a cgroup. With a systemd user
# manager (the service user has lingering on, and the server passes its
# XDG_RUNTIME_DIR / DBUS_SESSION_BUS_ADDRESS through), each run gets its
# own transient scope: `systemd-run --user --scope` with MemoryMax
# (PLAY_MEM, default 4G; swap off) and TasksMax (PLAY_PIDS, default 128),
# so a run past its memory is OOM-killed alone. Without one, only the
# prlimit caps hold, and the service itself needs MemoryMax= and
# TasksMax= in its unit. PLAY_SCOPE=off skips the scope.
#
# Needs bubblewrap and util-linux's prlimit. PLAY_NABIC must be the
# toolchain's own nabic (not the ~/.nabi/bin proxy), so its lib/ is bound;
# the nabi and nabils beside it run `fmt` and the language requests. The
# toolchain is bound read-only, so warm its cache once beforehand
# (scripts/warm.sh <toolchain>): nabic then reads the standard library's
# stages from it instead of building them for every compile.
set -eu
# Mounts go in order: /tmp's tmpfs first, then the job directory (often
# under /tmp) on top of it.

mem=$(printf '%s' "${PLAY_MEM:-4G}" | tr 'kmgt' 'KMGT')
pids=${PLAY_PIDS:-128}

# Whether this user has a systemd manager to make scopes in.
has_scope() {
  [ "${PLAY_SCOPE:-auto}" != off ] || return 1
  command -v systemd-run >/dev/null || return 1
  [ -n "${XDG_RUNTIME_DIR:-}" ] && [ -S "$XDG_RUNTIME_DIR/bus" ] || [ -n "${DBUS_SESSION_BUS_ADDRESS:-}" ]
}

[ "${1-}" = --kill ] && exit 0
if [ "${1-}" = --check ]; then
  for t in bwrap prlimit; do
    command -v $t >/dev/null || { echo "no $t" >&2; exit 1; }
  done
  bwrap --unshare-all --ro-bind / / -- /bin/true 2>/dev/null || { echo "bwrap cannot make a sandbox" >&2; exit 1; }
  if has_scope; then
    systemd-run --user --scope --quiet --collect -p MemoryMax="$mem" -p TasksMax="$pids" -- /bin/true 2>/dev/null ||
      { echo "systemd-run cannot make a scope; set PLAY_SCOPE=off, or enable lingering for this user" >&2; exit 1; }
  fi
  exit 0
fi
[ $# -ge 1 ] || { echo "usage: sandbox.sh <toolchain>/bin/nabic|nabi|nabils <args..>" >&2; exit 2; }
tool=$(basename "$1")
case $tool in
  nabic | nabi | nabils) ;;
  *) echo "sandbox.sh: runs nabic, nabi or nabils, not $tool" >&2; exit 2 ;;
esac
root=$(cd "$(dirname "$1")/.." && pwd)
shift
job=$(pwd)
deps=${PLAY_DEPS:-}
[ -z "$deps" ] || [ -d "$deps" ] || { echo "sandbox.sh: PLAY_DEPS=$deps is not a directory" >&2; exit 2; }

set -- prlimit --as=17179869184 --cpu=60 --fsize=67108864 --core=0 -- \
  bwrap --unshare-all --die-with-parent --new-session --clearenv \
    --setenv PATH /usr/bin:/bin --setenv HOME "$job" --setenv TMPDIR "$job" \
    --setenv NO_COLOR 1 --setenv NABI_INCREMENTAL 0 \
    --ro-bind /usr /usr \
    --ro-bind-try /lib /lib --ro-bind-try /lib64 /lib64 \
    --proc /proc --tmpfs /dev --dev-bind /dev/null /dev/null --tmpfs /tmp \
    --ro-bind "$root" "$root" \
    ${deps:+--ro-bind "$deps" "$deps"} \
    --bind "$job" "$job" --chdir "$job" \
    -- "$root/bin/$tool" "$@"
if has_scope; then
  set -- systemd-run --user --scope --quiet --collect \
    -p MemoryMax="$mem" -p MemorySwapMax=0 -p TasksMax="$pids" -- "$@"
fi
# --die-with-parent follows the thread that started bwrap, not its
# process: a nabils session outlives the server thread that started it,
# so this shell stays as bwrap's parent (killing it still ends the
# sandbox).
if [ "$tool" = nabils ]; then
  "$@"
  exit
fi
exec "$@"
