"""Observe actual reservation order across uneven queues on disposable PostgreSQL."""
from uuid import uuid4

from recovery_probe import Job, OutboxEvent, connection, jobs, require
from access.models import Engagement
from workflow import outbox, sample


def main():
    with connection.cursor() as cursor:
        cursor.execute("SELECT current_database(),current_user")
        require(cursor.fetchone()==("kashif_test","kashif_test_worker"),"unsafe target")
    large, small = Engagement.objects.order_by("pk").values_list("pk",flat=True)[:2]
    topic = sample.QUEUE+".fairness"
    for case in [large]*12+[small]*2:
        job=Job.objects.create(owner_type="test.fairness",owner_ref=uuid4(),effect_key=uuid4(),
                               engagement_id=case,queue=topic)
        event=jobs._event(job,"queued",jobs.now())
        OutboxEvent.objects.create(job=job,topic=topic,contract_version=1,
                                   message_id=uuid4(),event_ref=event.pk,available_at=jobs.now())
    order=[]
    for _ in range(4):
        attempt=outbox.reserve(topic)
        order.append(attempt.outbox.job.engagement_id)
        outbox.record(attempt,"confirmed")
    require(order==[large,small,large,small],"starved a small engagement")
    print("D04.3 fairness: backlogs 12 vs 2, small engagement served on turns 2 and 4",flush=True)


if __name__=="__main__":
    main()
