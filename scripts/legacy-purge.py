#!/usr/bin/env python3
# SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
# SPDX-License-Identifier: MIT
"""Preview or apply an outdoor legacy purge through the authenticated shared host."""
import argparse
import hashlib
import json
from pathlib import Path
import sys
import time
from urllib.error import HTTPError
from urllib.parse import quote, urlparse
from urllib.request import Request, build_opener, HTTPRedirectHandler, ProxyHandler


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(',', ':')).encode()).hexdigest()


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


class Relay:
    def __init__(self, base, context):
        url = urlparse(base)
        if (url.scheme != 'http' or url.hostname not in ('127.0.0.1', 'localhost', '::1')
                or url.username or url.password or url.path not in ('', '/') or url.query or url.fragment):
            raise ValueError('Use a loopback HTTP origin')
        self.base = base.rstrip('/')
        self.session = context['session']
        self.headers = {'Content-Type': 'application/json', 'X-Landscaper': '1',
                        'X-Canvas-Token': context['token']}
        self.opener = build_opener(ProxyHandler({}), NoRedirect())

    def request(self, path, body=None, suffix=''):
        url = self.base + path + '?session=' + quote(self.session, safe='') + suffix
        data = None if body is None else json.dumps(body).encode()
        try:
            with self.opener.open(Request(url, data=data, headers=self.headers), timeout=10) as response:
                return json.load(response)
        except HTTPError as exc:
            if path == '/api/canvas/result':
                try:
                    if 'unknown operation' in json.load(exc).get('error', '').lower():
                        return None
                except (ValueError, AttributeError):
                    pass
            raise RuntimeError('Shared relay rejected request (HTTP %s)' % exc.code) from None

    def state(self):
        return self.request('/api/canvas', suffix='&snapshot=1')

    def receipt(self, op):
        return self.request('/api/canvas/result', suffix='&op=' + quote(op, safe=''))

    def submit(self, area, command, op):
        return self.request('/api/canvas/command', {'area': area, 'command': command, 'op': op})


def wait_for_receipt(relay, area, command, op, receipt=None):
    if receipt is None:
        receipt = relay.submit(area, command, op)
    deadline = time.monotonic() + 180
    while receipt.get('status') != 'applied':
        if time.monotonic() >= deadline:
            raise TimeoutError('Operation pending; retry the same plan to recover its receipt')
        time.sleep(.2)
        receipt = relay.receipt(op)
        if receipt is None:
            raise RuntimeError('Operation receipt unavailable')
    if receipt.get('error'):
        raise RuntimeError('Host rejected operation; preview again after checking host status')
    return receipt


def preview_plan(relay, ground, scenery, grass, attempt=0):
    if not (ground or scenery):
        raise ValueError('Choose --ground and/or --scenery')
    state = relay.state()
    if not state.get('connected'):
        raise RuntimeError('Shared host is disconnected')
    snapshot = state['snapshot']
    revision = state['revision']
    area = snapshot['name']
    command = {'type': 'brush', 'tool': 'paint', 'revision': revision,
               'legacyPurge': {'action': 'preview', 'ground': ground, 'scenery': scenery, 'grass': grass}}
    identity = {'sessionHash': digest(relay.session), 'area': area, 'revision': revision,
                'snapshotHash': digest(snapshot), 'attempt': attempt}
    op = 'legacy-preview-' + digest([identity, command])[:32]
    receipt = wait_for_receipt(relay, area, command, op)
    summary = receipt['result']['legacyPurge']
    if receipt.get('changed') or receipt['revision'] != revision:
        raise RuntimeError('Preview did not retain the original revision')
    apply = {**command, 'legacyPurge': {**command['legacyPurge'], 'action': 'apply', 'base': summary['base']}}
    plan = {**identity, 'command': apply}
    plan['operation'] = 'legacy-purge-' + digest(plan)[:32]
    return plan, summary


def apply_plan(relay, plan):
    expected = 'legacy-purge-' + digest({k: v for k, v in plan.items() if k != 'operation'})[:32]
    if plan['sessionHash'] != digest(relay.session) or plan['operation'] != expected:
        raise ValueError('Plan belongs to a different session or was modified')
    command = plan['command']
    if (command.get('type') != 'brush' or command.get('tool') != 'paint'
            or command.get('legacyPurge', {}).get('action') != 'apply'
            or command.get('revision') != plan['revision']):
        raise ValueError('Invalid purge plan')
    op = plan['operation']
    # Receipt first: a successful retry must work even after the revision advanced.
    receipt = relay.receipt(op)
    if receipt is None:
        state = relay.state()
        if (not state.get('connected') or state['revision'] != plan['revision'] or state['snapshot']['name'] != plan['area']
                or digest(state['snapshot']) != plan['snapshotHash']):
            raise RuntimeError('Live snapshot changed; create a new preview')
    return wait_for_receipt(relay, plan['area'], command, op, receipt)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--context', type=Path, required=True)
    parser.add_argument('--base-url', default='http://127.0.0.1:8766')
    parser.add_argument('--ground', action='store_true')
    parser.add_argument('--scenery', action='store_true')
    parser.add_argument('--grass', default='grassMedium')
    parser.add_argument('--attempt', type=int, default=0, help='New reviewed attempt after a rejected operation')
    parser.add_argument('--plan', type=Path, help='Write the reviewed dry-run plan (new file only)')
    parser.add_argument('--apply', type=Path, help='Explicitly apply a previously saved plan')
    args = parser.parse_args()
    relay = Relay(args.base_url, json.loads(args.context.read_text()))
    if args.apply:
        if args.ground or args.scenery or args.plan or args.attempt:
            raise ValueError('Apply uses only the reviewed plan scopes')
        receipt = apply_plan(relay, json.loads(args.apply.read_text()))
        print(json.dumps({k: receipt.get(k) for k in ('op', 'revision', 'changed', 'status', 'result')}, indent=2))
    else:
        if args.attempt < 0:
            raise ValueError('Attempt must be nonnegative')
        plan, summary = preview_plan(relay, args.ground, args.scenery, args.grass, args.attempt)
        if args.plan and not summary.get('blocked'):
            with args.plan.open('x') as out:
                json.dump(plan, out, indent=2)
        print(json.dumps({'dryRun': True, 'operation': plan['operation'], 'preview': summary}, indent=2))


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, KeyError, RuntimeError, TypeError):
        # Never emit URLs, context data, response bodies or tracebacks containing credentials.
        print('Legacy purge failed. Verify the private context, connected host, scope and preview revision.', file=sys.stderr)
        sys.exit(1)
