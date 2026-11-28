#!/usr/bin/env python3
# SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
# SPDX-License-Identifier: MIT
"""Submit a reviewed conversion through a live loopback host, with exact snapshot guard."""
import argparse
import hashlib
import json
from pathlib import Path
import time
from urllib.parse import quote, urlparse
from urllib.request import Request, urlopen


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--command', type=Path, required=True)
    parser.add_argument('--source-snapshot', type=Path, required=True)
    parser.add_argument('--context', type=Path, required=True, help='Private JSON containing session and token; token is never printed')
    parser.add_argument('--base-url', default='http://127.0.0.1:8766')
    parser.add_argument('--receipt', type=Path)
    args = parser.parse_args()
    url = urlparse(args.base_url)
    if url.scheme != 'http' or url.hostname not in ['127.0.0.1','localhost','::1'] or url.username or url.password:
        raise ValueError('Submission is restricted to the local shared host')
    context = json.loads(args.context.read_text())
    headers = {'Content-Type':'application/json','X-Canvas-Token':context['token'],'X-Landscaper':'1'}
    session = quote(context['session'],safe='')
    def request(path,body=None):
        data = json.dumps(body).encode() if body is not None else None
        with urlopen(Request(args.base_url.rstrip('/')+path,data=data,headers=headers),timeout=10) as response:
            return json.load(response)
    source = json.loads(args.source_snapshot.read_text())
    state = request('/api/canvas?session='+session+'&snapshot=1')
    if state['snapshot'] != source: raise ValueError('Live map changed. Regenerate from its current snapshot.')
    command = json.loads(args.command.read_text())
    if command.get('type') != 'brush' or command.get('tool') != 'paint' or 'conversion' not in command:
        raise ValueError('Expected a reviewed road conversion command')
    conversion = command['conversion']
    if conversion['palette'] != source['palette'] or conversion['existing'] != source.get('paintCurves',[]):
        raise ValueError('Conversion does not match its source snapshot')
    operation = 'road-convert-'+hashlib.sha256(json.dumps(command,sort_keys=True).encode()).hexdigest()[:32]
    command['revision'] = state['revision']
    body = {'op':operation,'area':source['name'],'command':command}
    deadline = time.monotonic()+10
    while True:
        # Retrying the same operation asks for its receipt; the relay deduplicates.
        receipt = request('/api/canvas/command?session='+session,body)
        if receipt.get('status') == 'applied': break
        if time.monotonic() >= deadline: raise TimeoutError('Conversion still queued; retain the operation ID '+operation)
        time.sleep(.2)
    if args.receipt:
        with args.receipt.open('x') as out: json.dump(receipt,out,indent=2)
    print(json.dumps(receipt))
    if receipt.get('error') or not receipt.get('changed'): raise RuntimeError('Host did not apply the conversion')

if __name__ == '__main__': main()
