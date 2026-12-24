"""Synthetic load transitions only. Do not exhaust the development machine."""
from pathlib import Path
import sys
import unittest

sys.path.insert(0,str(Path(__file__).resolve().parents[2]/"apps/server"))
from operations.capacity import Admission, MIB


class CapacityTest(unittest.TestCase):
    def test_recovery(self):
        gate = Admission()
        def sample(**values):
            values = {"cpu":21,"memory":52,"free":2048*MIB,**values}
            return gate.update(**values)
        self.assertEqual(sample(),"normal")
        self.assertEqual(sample(cpu=96),"limited")
        self.assertEqual(sample(free=120*MIB),"paused")
        self.assertFalse(gate.permit(100))
        self.assertEqual([sample() for _ in range(3)],["paused","paused","limited"])
        self.assertTrue(gate.permit(101))
        self.assertFalse(gate.permit(102))
        self.assertEqual(sample(memory=94),"limited")
        self.assertEqual([sample() for _ in range(3)],["limited","limited","normal"])
        self.assertEqual(sample(free=None),"paused")
