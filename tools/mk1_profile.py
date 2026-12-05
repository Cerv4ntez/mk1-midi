#!/usr/bin/env python3
"""Install and switch mk1-midi profiles.

  mk1_profile.py install NAME FILE   copy FILE to profiles/NAME.json and activate it
  mk1_profile.py use NAME            activate an installed profile ('' = none)
  mk1_profile.py restore BACKUP FILE put back, in the base settings, every value
                                     FILE overrides, as BACKUP had it (undoes the
                                     old installers that merged into config.json)
"""
import json
import os
import shutil
import sys
from pathlib import Path

from gi.repository import Gio, GLib

BUS_NAME = 'io.github.cerv4ntez.Mk1Midi'
OBJ_PATH = '/io/github/cerv4ntez/Mk1Midi'
IFACE = 'io.github.cerv4ntez.Mk1Midi1'
CONFIG_DIR = Path(os.environ.get('XDG_CONFIG_HOME') or Path.home() / '.config') / 'mk1-midi'
PROFILE_DIR = CONFIG_DIR / 'profiles'
NOT_SETTINGS = ('label',)


def daemon():
    try:
        return Gio.DBusProxy.new_for_bus_sync(
            Gio.BusType.SESSION, Gio.DBusProxyFlags.DO_NOT_AUTO_START, None,
            BUS_NAME, OBJ_PATH, IFACE, None)
    except GLib.Error as e:
        sys.exit(f'Cannot reach the session bus: {e.message}')


def call(proxy, method, args=None):
    try:
        return proxy.call_sync(method, args, Gio.DBusCallFlags.NONE, -1, None).unpack()
    except GLib.Error as e:
        Gio.DBusError.strip_remote_error(e)     # drop the "GDBus.Error:..." prefix
        sys.exit(f'mk1-midi: {e.message}\nIs mk1-midi.service running and up to date '
                 '(./install.sh in the repository root)?')


def read_json(path):
    try:
        data = json.loads(Path(path).read_text())
    except (OSError, ValueError) as e:
        sys.exit(f'Cannot read {path}: {e}')
    if not isinstance(data, dict):
        sys.exit(f'{path} must hold a JSON object')
    return data


def leaves(obj, path=()):
    """Every [path] a profile sets; lists count as one value."""
    for key, value in obj.items():
        if isinstance(value, dict):
            yield from leaves(value, path + (key,))
        else:
            yield path + (key,)


def get_path(obj, path):
    for key in path:
        if not isinstance(obj, dict) or key not in obj:
            return KeyError
        obj = obj[key]
    return obj


def set_path(obj, path, value):
    for key in path[:-1]:
        obj = obj.setdefault(key, {})
    if value is KeyError:
        obj.pop(path[-1], None)     # the daemon fills in the default
    else:
        obj[path[-1]] = value


def install(name, path):
    if not name or '/' in name or name.startswith('.'):
        sys.exit(f'Invalid profile name {name!r}: use a plain name such as "ableton".')
    read_json(path)                 # refuse to install something broken
    PROFILE_DIR.mkdir(parents=True, exist_ok=True)
    dest = PROFILE_DIR / f'{name}.json'
    shutil.copyfile(path, dest)
    print(f'Profile installed: {dest}')
    use(name)


def use(name):
    call(daemon(), 'SetProfile', GLib.Variant('(s)', (name,)))
    print(f'Active mk1-midi profile: {name or "none"}')


def restore(backup_path, profile_path):
    backup = read_json(backup_path)
    profile = {k: v for k, v in read_json(profile_path).items() if k not in NOT_SETTINGS}
    proxy = daemon()
    base = json.loads(call(proxy, 'GetConfig')[0])
    changed = 0
    for path in leaves(profile):
        old = get_path(backup, path)
        if get_path(base, path) != old:
            set_path(base, path, old)
            changed += 1
    if changed:
        call(proxy, 'SetConfig', GLib.Variant('(s)', (json.dumps(base),)))
    print(f'Restored {changed} setting(s) from {backup_path}')


def main(argv):
    if len(argv) == 3 and argv[0] == 'install':
        install(argv[1], argv[2])
    elif len(argv) == 2 and argv[0] == 'use':
        use(argv[1])
    elif len(argv) == 3 and argv[0] == 'restore':
        restore(argv[1], argv[2])
    else:
        sys.exit(__doc__)


if __name__ == '__main__':
    main(sys.argv[1:])
