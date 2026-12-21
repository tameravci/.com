---
title: "Self-healing Pi Hole setup with auto updates (Raspberry Pi 3 B+)"
slug: "self-healing-pi-hole-setup-with-auto-updates-raspberry-pi-3-b"
date: 2021-08-19
description: "I'll admit it. I own a raspberry pi 3 B+ for pretty much no other reason than running Pi Hole. And it's worth it! Pi Hole is essentially a network-wide..."
tags: ["engineering", "smart house"]
---

I'll admit it. I own a raspberry pi 3 B+ for pretty much no other reason than running Pi Hole. And it's worth it! Pi Hole is essentially a network-wide ad-blocking DNS server that you can setup on your Pi (or any other always on machine really) to block (most) incoming ads. It's a neat way of doing a favor to all your devices at your home network and cutting the ads as close to the source as possible.

The reason why it's mostly working and not 100% is because some providers like Hulu and Youtube seem to be working around it by streaming ads from the same endpoints they serve the contents from. In those cases, either the provider's app is literally broken (hulu) or the ads still make it through now and then (but still more bearable than using free youtube with 100% ads)..

Setup and installation is pretty simple if you follow their website - one thing you have to do manually is going into your router's admin dashboard and setting the pi's IP as your dns server and voila. If you are running into problems with setting up pi-hole, just google it. There's a ton of resources and FAQ out there.

My problem was leaving the pi up and running on its own in a reliable fashion. I had the following problems and here's how I solved them.

1. The ad business is huge so the set of endpoints is constantly changing so you have to keep updating your pi hole and I'm afraid they don't have auto updates yet. A cron job is all we need. Add the following to your crontab (*sudo crontab -e*) with whatever frequency you think is reasonable.

```markdown
0 0 * * 0 pihole -up
```

1. This problem was the most annoying of all. My Pi would freeze completely randomly at unpredictable times. It's super annoying because everything starts taking longer (especially youtube app on samsung tv). It wasn't completely taking my network down but I think every attempt to reach the dns server was somewhat failing and adding to the latency. Initially, I had no idea what was happening with the Pi and I didn't really bother to go through the logs so I just added this auto restart below which I thought initially helped but it hadn't completely mitigated the problem because it was still happening time to time albeit with less frequency

```markdown
9 11 * * * /sbin/shutdown -r now
```

Later as I was fixing the third problem, it literally happened while I was ssh'd into the machine. Kernel panic!

```markdown
Message from syslogd@raspberrypi at Aug 14 10:36:17 ...
 kernel:[84416.812407] Internal error: Oops: 17 [#1] SMP ARM

Message from syslogd@raspberrypi at Aug 14 10:36:17 ...
 kernel:[84416.902766] Process khungtaskd (pid: 29, stack limit = 0xb9e52210)

Message from syslogd@raspberrypi at Aug 14 10:36:17 ...
 kernel:[84416.909035] Stack: (0xb9e53f08 to 0xb9e54000)
```

I started researching this error 17 but there wasn't much that I could do. It appears it's an hardware failure related to the bad sectors on my RAM. I ran memtester for a little bit but nothing really stood out. I decided to roll up my sleeves and do it the hacky way. Add one more line to the cron jobs

```markdown
@reboot home/pi/kernel-panic-script.sh
```

where this script would run at every reboot:

```markdown
tail -F /var/log/kern.log | \
        while read line
        do
                if echo "$line" | grep "Internal error: Oops: 17"
                then
                        reboot
                fi
        done
```

Oh well.. it gets the job done.

1. The third problem was a red herring. The CPU temperature was getting up to 60-70C and I thought this was one of the contributing factors to the freeze so I bought a little fan and a heatsink for the pi. Not sure if this was part of the reason but it definitely helped cool down the cpu by a lot. It doesn't go higher than ~35C anymore.

It's been more than two months now and my pi hasn't frozen since (well, technically it probably got frozen several times but it never failed to recover on its own). Not to mention Pi Hole is also always up-to-date and and with the fans, I think I might have extended the cpu life. Let's see how long it will last.
