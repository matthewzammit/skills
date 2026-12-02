# File the pass

Only after a yes. Filing is outward-facing: other people see the tickets.

## The pass number

Each audit is one pass, numbered from 1: "Security Audit pass 1", "Security Audit pass 2". Before filing, search
the ticket tool and the records folder for earlier passes. Take the next number, and read their open findings: a
finding already filed is linked, not filed again.

## The epic

One epic or parent ticket per pass. Its description holds the plain summary, the Top 5 and a link to the report in
the repo.

## One ticket per finding

Name it by area first: "Sign-in: a late refresh can sign you back in". The body carries:

- what goes wrong, in a sentence a non-engineer can read;
- the trigger, step by step;
- the location (file:line);
- the minimal fix, and tactical or structural;
- the severity, and the rank in the Top 5 if it has one;
- for UNVERIFIED, what could not be checked and who can check it.

A finding whose fix belongs to another team gets a ticket in their tracker too, linked to one in yours that waits
on it. Fix your own side first where you can (stop logging the value, stop trusting the answer), and send the
other team's ask only after the person agrees.

One ticket per command, and check each one was created before the next. A batch that fails half way leaves you not
knowing which exist.

## With no ticket tool

The report is the list. Give each finding an id (`F1`, `F2`) so fixes and the next pass can name it.
