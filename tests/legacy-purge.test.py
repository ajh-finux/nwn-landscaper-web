# SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
# SPDX-License-Identifier: MIT
import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location('legacy_purge', Path(__file__).parents[1] / 'scripts' / 'legacy-purge.py')
purge = importlib.util.module_from_spec(spec)
spec.loader.exec_module(purge)


class Relay:
    session = 'fixture-secret-session'

    def __init__(self):
        self.snapshot = {'name': 'fixture', 'materials': 'AAA='}
        self.revision = 7
        self.receipts = {}
        self.posts = 0

    def state(self):
        return {'snapshot': dict(self.snapshot), 'revision': self.revision, 'connected': True}

    def receipt(self, op):
        return self.receipts.get(op)

    def submit(self, area, command, op):
        if op in self.receipts:
            return self.receipts[op]
        self.posts += 1
        changed = command['legacyPurge']['action'] == 'apply'
        if changed:
            self.snapshot['materials'] = 'AQE='
            self.revision += 1
        receipt = {'status': 'applied', 'changed': changed, 'revision': self.revision,
                   'op': op, 'result': {'legacyPurge': {'base': 'verified'}}}
        self.receipts[op] = receipt
        return receipt


class LegacyPurgeTest(unittest.TestCase):
    def test_dry_run_and_receipt_retry(self):
        relay = Relay()
        before = relay.state()
        plan, _ = purge.preview_plan(relay, True, True, 'grassMedium')
        self.assertEqual(relay.state(), before)
        self.assertEqual(plan, purge.preview_plan(relay, True, True, 'grassMedium')[0])
        self.assertNotIn(relay.session, str(plan))
        receipt = purge.apply_plan(relay, plan)
        self.assertTrue(receipt['changed'])
        self.assertEqual(relay.posts, 2)
        self.assertEqual(purge.apply_plan(relay, plan), receipt)
        self.assertEqual(relay.posts, 2)

    def test_stale_and_tampered_plan_rejected_before_post(self):
        relay = Relay()
        plan, _ = purge.preview_plan(relay, False, True, 'grassMedium')
        relay.snapshot['materials'] = 'changed'
        with self.assertRaises(RuntimeError):
            purge.apply_plan(relay, plan)
        plan['command']['legacyPurge']['ground'] = True
        with self.assertRaises(ValueError):
            purge.apply_plan(relay, plan)
        self.assertEqual(relay.posts, 1)

    def test_different_session_and_nonlocal_origins_rejected(self):
        relay = Relay()
        plan, _ = purge.preview_plan(relay, False, True, 'grassMedium')
        relay.session = 'other'
        with self.assertRaises(ValueError):
            purge.apply_plan(relay, plan)
        for base in ['https://127.0.0.1:8766', 'http://example.com', 'http://user@localhost', 'http://localhost/path']:
            with self.assertRaises(ValueError):
                purge.Relay(base, {'session': 'private', 'token': 'secret'})


if __name__ == '__main__':
    unittest.main()
