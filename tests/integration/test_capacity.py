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

    def test_unknown_pressure_breaks_the_healthy_streak(self):
        for mode in ("limited", "paused"):
            for cpu, memory in ((None, 24), (35, None), (-1, 31), (15, float("nan"))):
                with self.subTest(mode=mode, cpu=cpu, memory=memory):
                    gate = Admission(mode=mode, healthy=2)
                    self.assertEqual(gate.update(cpu, memory, 800*MIB), mode)
                    self.assertEqual(gate.healthy, 0)
        self.assertEqual(Admission().update(None, 99, 800*MIB), "paused")
        self.assertEqual(Admission().update(97, None, 800*MIB), "limited")

    def test_counter_resets_are_not_healthy_samples(self):
        from unittest.mock import patch
        from operations.capacity import Monitor
        monitor = Monitor()
        samples = [(20, 100, 99), (100, 200, 20), (250, 300, 20), (None, None, 20),
                   (410, 500, 20), (405, 600, 20), (80, 100, 20), (170, 200, 20)]
        with patch("operations.capacity.counters", side_effect=samples), \
                patch("operations.capacity.shutil.disk_usage") as usage:
            usage.return_value.free = 800*MIB
            for expected in [None, 20, None, None, None, None, None, 10]:
                monitor.next_read = 0
                monitor.sample(".")
                self.assertEqual(monitor.metrics["host_cpu"], expected)
                self.assertEqual(monitor.gate.mode, "paused")
