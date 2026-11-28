# SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
# SPDX-License-Identifier: MIT

import contextlib
import importlib.util
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location('submit_road_conversion',Path(__file__).parents[1]/'scripts/submit-road-conversion.py')
submit = importlib.util.module_from_spec(spec)
spec.loader.exec_module(submit)

class SubmitTests(unittest.TestCase):
    def fixture(self,root):
        source={'name':'fixture','palette':['grass'],'paintCurves':[]}
        command={'type':'brush','tool':'paint','conversion':{'palette':['grass'],'existing':[]}}
        for name,data in [('source',source),('command',command),('context',{'session':'session','token':'private-test-token'})]:
            (root/(name+'.json')).write_text(json.dumps(data))
        return source,['submit','--command',str(root/'command.json'),'--source-snapshot',str(root/'source.json'),'--context',str(root/'context.json')]

    def test_submission_checks_snapshot_and_retries_one_deduplicated_operation(self):
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp); source,argv=self.fixture(root); sent=[]
            def open_request(request,timeout):
                sent.append(request)
                if request.data is None: answer={'snapshot':source,'revision':17}
                else: answer={'status':'queued' if len(sent)==2 else 'applied','changed':True,'error':None}
                return io.BytesIO(json.dumps(answer).encode())
            output=io.StringIO()
            with patch.object(sys,'argv',argv),patch.object(submit,'urlopen',open_request),patch.object(submit.time,'sleep'),contextlib.redirect_stdout(output):
                submit.main()
            first,second=[json.loads(r.data) for r in sent[1:]]
            self.assertEqual(first,second)
            self.assertEqual(first['command']['revision'],17)
            self.assertEqual(first['area'],'fixture')
            self.assertEqual(sent[0].get_header('X-landscaper'),'1')
            self.assertNotIn('private-test-token',output.getvalue())

    def test_changed_map_is_rejected_before_post(self):
        with tempfile.TemporaryDirectory() as temp:
            source,argv=self.fixture(Path(temp)); calls=[]
            def open_request(request,timeout):
                calls.append(request)
                return io.BytesIO(json.dumps({'snapshot':{**source,'name':'changed'},'revision':18}).encode())
            with patch.object(sys,'argv',argv),patch.object(submit,'urlopen',open_request):
                with self.assertRaisesRegex(ValueError,'Live map changed'): submit.main()
            self.assertEqual(len(calls),1)
            self.assertIsNone(calls[0].data)

    def test_external_host_is_rejected_without_network(self):
        with tempfile.TemporaryDirectory() as temp:
            _,argv=self.fixture(Path(temp)); argv += ['--base-url','https://example.com']
            with patch.object(sys,'argv',argv),patch.object(submit,'urlopen') as opening:
                with self.assertRaisesRegex(ValueError,'local shared host'): submit.main()
                opening.assert_not_called()

if __name__ == '__main__': unittest.main()
