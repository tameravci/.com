---
title: "Personal life backups: lessons in redundancy"
slug: "personal-life-backups-lessons-in-redundancy"
date: 2022-11-26
description: "I started to feel anxious about losing my data."
tags: ["engineering", "life"]
---

I started to feel anxious about losing my data.

We rely too much on for-profit companies which we have no control over. No, this isn’t a rant about crypto or ftx or anything. You should have your own cold wallets for that. You dug yourself in that hole.

I’m talking about everything else. Memories, photos, videos etc. Your essays, your documents.

My notion repo. My second brain.

But primarily photos. If I were to rank stuff that I’m afraid to lose, photos would take the first place. It’s your memories. Imagine losing them! 

![](img-01.webp)

For me, it’s all on Google Photos. I just exported everything which was more than 170GB and dumped them all in another cloud service provider (AWS s3)

AWS s3 provides very reasonable pricing - especially for items that I know I won’t access for a long time, if ever. Their deep glacier archives does just that. dirt cheap - we are talking about cents/month.

This begs the question - why do I worry about Google losing my data. I am not really worried about them messing up something technically, am I? After all, they have some of the best engineers working for them. A catastrophic failure at that scale isn’t that realistic. Plus, they have major redundancy against stuff like natural disasters/earthquake etc. with their regional datacenters.

What I’m worried about is something else. It isn’t something unique to Google. All service providers are subject to this risk. Google, Amazon, Microsoft etc.

Firstly, they care about profits. If it’s not making enough money for their ad business they are out. This is because all their products are super inexpensive to use, if not completely free.

Secondly, they all have ideologies. At the end of the day, they preach certain values. If you ever go against them, they ban you. Plain and simple. Obviously, you views have to be super controversial (and public I guess) but still - that risk exists. And then you have limited recourse. Why would you take this huge risk?

And then there are other stupid risks like Google mistakenly tagging you as criminal (see the case of this one person taking pictures of his own baby but then getting tagged as pedophile). It apparently took this guy forever to regain access because it’s on the customer to provide evidence against all of that. It’s just a mess. Even if you aren’t guilty. Doesn’t matter. Google and these big players like to play it safe.

The final risk is that the service provider going bankrupt. These things happen so fast that you may never even get a chance to export your data. You should take advantage of the export functionality while you can.

So then, why do I take a backup on another provider like AWS? Doesn’t AWS have the same risks? Absolutely. Remember the right wing social network that was running on AWS and how they shut them down. I don’t agree with that particular decision but you know what - users don’t get a say in this (just for clarification, I am not a user on that social network but I’m a big user of AWS, lol, I even work there - I don’t speak for AWS though).

The answer is that it helps me mitigate risk. It doesn’t eliminate the risk. But until I setup my local backup servers (like NAS) at home, I’m still vulnerable. It’s just that I’m not as vulnerable as I were when my photos only lived on Google. I now have some redundancy.

Even if I had my data completely locally at home running on private servers, I wouldn’t delete my data off of Amazon or Google. What if I lost my house due to an earthquake or a fire? The insurance can pay me for the furniture and I can go buy some new but what about my photos? The best combo for me is 2 providers + local. Ideally, the second backup on AWS is encrypted but then the question is where do you store the key? Same concerns apply so I didn’t encrypt. Can’t encrypt google one anyways since I actually like the features Google provides like face recognition and face based search

So what do I backup exactly:

- google photos (everything)
- notion backup (all data exported in markdown format)
- general data backup (this doesn’t include everything on Gdrive but it should)
- twitter backup

This lets me sleep better at night. But until I have a local backup, I won’t be done

Pro tip: For major uploads like ~50GB> (unless you have like 10gbps internet) is to use [rclone](https://github.com/rclone/rclone). It takes care of retries and multipart uploads to pretty much any major provider. The CLI interface is one of the best I tried so far.
