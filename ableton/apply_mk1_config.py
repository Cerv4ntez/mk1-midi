#!/usr/bin/env python3
"""Deep-merge a JSON override into the running mk1-midi daemon's config via D-Bus.
The daemon applies it immediately and saves it to ~/.config/mk1-midi/config.json."""
import json
import sys

from gi.repository import Gio, GLib


def deep_merge(base, over):
    for k, v in over.items():
        if isinstance(v, dict) and isinstance(base.get(k), dict):
            deep_merge(base[k], v)
        else:
            base[k] = v
    return base


def main(path):
    try:
        with open(path) as f:
            override = json.load(f)
    except (OSError, json.JSONDecodeError) as e:
        sys.exit(f'Cannot read config override {path}: {e}')
    try:
        proxy = Gio.DBusProxy.new_for_bus_sync(
            Gio.BusType.SESSION, Gio.DBusProxyFlags.NONE, None,
            'io.github.cerv4ntez.Mk1Midi', '/io/github/cerv4ntez/Mk1Midi',
            'io.github.cerv4ntez.Mk1Midi1', None)
        current = json.loads(proxy.call_sync('GetConfig', None, 0, -1, None).unpack()[0])
    except GLib.Error as e:
        sys.exit(f'mk1-midi daemon not reachable over D-Bus ({e.message}); '
                 'is mk1-midi.service running?')
    except json.JSONDecodeError as e:
        sys.exit(f'mk1-midi daemon returned an unreadable config: {e}')
    cfg = deep_merge(current, override)
    try:
        proxy.call_sync('SetConfig', GLib.Variant('(s)', (json.dumps(cfg),)), 0, -1, None)
    except GLib.Error as e:
        sys.exit(f'mk1-midi daemon rejected the merged config: {e.message}')
    print('mk1-midi config updated (groups -> CC, knobs -> relative, softkey labels)')


if __name__ == '__main__':
    main(sys.argv[1])
