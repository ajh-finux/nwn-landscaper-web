# SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
# SPDX-License-Identifier: MIT

import base64
import contextlib
import importlib.util
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest

import numpy as np
from scipy import ndimage as ndi

sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location('trace_roads', Path(__file__).parents[1]/'scripts/trace-roads.py')
trace = importlib.util.module_from_spec(spec)
spec.loader.exec_module(trace)

class TraceTests(unittest.TestCase):
    def test_three_branches_share_one_junction(self):
        mask = np.zeros((41,41),bool)
        mask[20,4:37] = True; mask[4:21,20] = True
        nodes,edges,_ = trace.graph(ndi.binary_dilation(mask,iterations=2))
        self.assertEqual(len(edges),3)
        endpoints = [node for edge in edges for node in [edge['from'],edge['to']]]
        self.assertEqual(max(endpoints.count(node) for node in endpoints),3)
        self.assertEqual(len(nodes),4)

    def test_closed_road_remains_one_editable_loop(self):
        yy,xx = np.mgrid[:41,:41]
        mask = abs(np.hypot(xx-20,yy-20)-10) < 1.5
        _,edges,_ = trace.graph(mask)
        self.assertEqual(len(edges),1)
        self.assertEqual(edges[0]['pixels'][0],edges[0]['pixels'][-1])

    def test_trace_is_repeatable_and_preserves_grass_and_human_ownership(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp); imp=root/'fixture.import'; imp.mkdir()
            pick = np.zeros((128,128),np.uint8); pick[57:71,:] = 1
            (imp/'pick.bin').write_bytes(pick.tobytes())
            (imp/'pick.json').write_text(json.dumps({'height':128,'width':128,'per':64,'names':['tcm02_cobble01']}))
            materials=np.zeros((33,33),np.uint8); materials[14:19,10:15]=1
            human=16*33+20
            area={'tiles':2,'tilesY':2,'materials':base64.b64encode(materials.tobytes()).decode(),
                  'palette':['@import:fixture','@import:hrafnvik_meadow'],'paintCurves':[{'id':'human','runs':[[human,1,0]]}]}
            source=root/'source.json'; source.write_text(json.dumps(area)); before=source.read_bytes()
            argv=sys.argv
            try:
                for suffix in ['a','b']:
                    sys.argv=['trace-roads.py','--area',str(source),'--import-dir',str(imp),'--output-dir',str(root/suffix)]
                    with contextlib.redirect_stdout(io.StringIO()): trace.main()
            finally: sys.argv=argv
            self.assertEqual(source.read_bytes(),before)
            self.assertEqual((root/'a/command.json').read_bytes(),(root/'b/command.json').read_bytes())
            command=json.loads((root/'a/command.json').read_text())
            owned={k for c in command['conversion']['curves'] for start,count,*_ in c['runs'] for k in range(start,start+count)}
            self.assertNotIn(human,owned)
            self.assertTrue(all(materials.flat[k] == 0 for k in owned))
            self.assertGreater(len(owned),50)

if __name__ == '__main__': unittest.main()
