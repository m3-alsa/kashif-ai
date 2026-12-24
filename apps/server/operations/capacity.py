"""Local development admission policy. All metrics describe the worker host."""
from dataclasses import dataclass
import os
from pathlib import Path
import shutil
from time import monotonic

MIB = 1024**2


def counters():
    """Return cumulative idle/total CPU ticks and physical memory pressure."""
    if os.name == "nt":
        import ctypes as c
        class Memory(c.Structure):
            _fields_ = [("length", c.c_ulong), ("load", c.c_ulong), ("sizes", c.c_uint64 * 7)]
        status = Memory()
        status.length = c.sizeof(status)
        ram = status.load if c.windll.kernel32.GlobalMemoryStatusEx(c.byref(status)) else None
        idle, kernel, user = (c.c_uint64() for _ in range(3))
        if c.windll.kernel32.GetSystemTimes(c.byref(idle), c.byref(kernel), c.byref(user)):
            return idle.value, kernel.value+user.value, ram
        return None, None, ram
    with Path("/proc/stat").open() as stream:
        times = [int(t) for t in stream.readline().split()[1:9]]
    memory = {k:int(v.split()[0]) for k,v in
              (line.split(":",1) for line in Path("/proc/meminfo").read_text().splitlines())}
    return times[3]+times[4], sum(times), round(100*(1-memory["MemAvailable"]/memory["MemTotal"]),1)


@dataclass
class Admission:
    mode: str = "normal"
    healthy: int = 0
    next_start: float = 0

    def update(self,cpu,memory,free):
        """Escalate immediately, but require three healthy samples for each recovery step."""
        if free is None or free < 256*MIB or (memory or 0)>=98:
            self.mode,self.healthy = "paused",0
        elif (cpu or 0)>=90 or (memory or 0)>=90 or free<512*MIB:
            if self.mode!="paused":
                self.mode="limited"
            self.healthy=0
        elif self.mode!="normal" and (cpu or 0)<80 and (memory or 0)<85:
            self.healthy+=1
            if self.healthy==3:
                self.mode="limited" if self.mode=="paused" else "normal"
                self.healthy=0
        else:
            self.healthy=0
        return self.mode

    def permit(self,at):
        if self.mode=="paused" or (self.mode=="limited" and at<self.next_start):
            return False
        self.next_start=at+5
        return True


class Monitor:
    """Used by the existing worker. Does not create another polling service."""
    def __init__(self):
        self.gate=Admission()
        self.previous=None
        self.next_read=0
        self.metrics={}

    def sample(self,root):
        at=monotonic()
        if at<self.next_read:
            return
        self.next_read=at+5
        cpu=memory=free=None
        try:
            idle,total,memory=counters()
            if total is not None:
                if self.previous and total>self.previous[1]:
                    value=100*(1-(idle-self.previous[0])/(total-self.previous[1]))
                    cpu=round(max(0,min(100,value)),1)
                self.previous=idle,total
        except (AttributeError,OSError,IndexError,ValueError,KeyError,ZeroDivisionError):
            self.previous=None
        try:
            path=Path(root)
            free=shutil.disk_usage(next(p for p in (path,*path.parents) if p.exists())).free
        except (OSError,StopIteration,TypeError):
            pass
        self.metrics=dict(host_cpu=cpu,host_memory=memory,free_bytes=free,
                          admission=self.gate.update(cpu,memory,free))
