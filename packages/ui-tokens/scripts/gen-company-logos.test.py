import importlib.util
import unittest
from pathlib import Path
from unittest.mock import patch
import xml.etree.ElementTree as ET

SCRIPT = Path(__file__).with_name("gen-company-logos.py")
spec = importlib.util.spec_from_file_location("logos", SCRIPT)
g = importlib.util.module_from_spec(spec)
spec.loader.exec_module(g)
ANDROID = "{http://schemas.android.com/apk/res/android}"


class CompanyLogos(unittest.TestCase):
    def test_arc_flags_that_touch_the_next_number_are_written_apart(self):
        self.assertEqual(g.spaced_path("M1 2a.797.797 0 00-.856 0z"), "M 1 2 a .797 .797 0 0 0 -.856 0 z")
        self.assertEqual(g.spaced_path("M0 0a1 1 0 011.5.5"), "M 0 0 a 1 1 0 0 1 1.5 .5")

    def test_repeated_operands_keep_their_command(self):
        self.assertEqual(g.spaced_path("m1-2 3 4H5-6"), "m 1 -2 l 3 4 H 5 H -6")

    def test_broken_paths_are_refused(self):
        for path in ["1 2", "M1", "M0 0a1 1 0 2 1 1 1", "M0 0 X"]:
            with self.subTest(path=path), self.assertRaises(ValueError):
                g.spaced_path(path)

    def test_every_operand_of_every_shipped_path_stands_alone(self):
        for path, data in g.outputs().items():
            if path.parent.name != "drawable":
                continue
            for node in ET.fromstring(data).iter("path"):
                words = node.attrib[ANDROID + "pathData"].split()
                self.assertTrue(all(w.upper() in g.OPERANDS or g.NUMBER.fullmatch(w) for w in words), path.name)

    def test_a_changed_logo_file_stops_the_generator(self):
        read = Path.read_bytes
        with patch.object(Path, "read_bytes", lambda p: read(p) + (b" " if p.name == "openai.svg" else b"")):
            with self.assertRaises(ValueError):
                g.outputs()


if __name__ == "__main__":
    unittest.main()
