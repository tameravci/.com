---
title: "Revamped my website!"
slug: "revamped-my-website"
date: 2020-12-30
description: "Revamped my website at beta.tameravci.com"
tags: ["engineering"]
---

Revamped my website at [beta.tameravci.com](http://beta.tameravci.com/)

Heavily inspired by Fruition but instead of using Cloudflare, it's running on AWS (Cloudfront -> API GW -> Lambda workers) with [@NotionHQ](https://twitter.com/NotionHQ) as the CMS. A neat but hacky approach to reclaim pretty URLs!

Instead of using hosted solutions like [Super.so](http://super.so/), it's DIY & free (as long as you don't get a ton of traffic, which I doubt I will). I'm also going to move the blog to notion so it made sense to optimize for time to publish with everything in one place

Since it's loading a full notion page, it's a bit slow but two things that can speed it up: a) Lambda@Edge with the direct CDN trigger b) Scrape the notion pages, generate a lightweight static site, and then host that (see Loconotion)... but I'm too lazy to put more time into it

You can also export your pages as HTML on notion but loconotion parses the whole tree starting from the homepage and it's better at keeping the style. However, static hosting will always be limited in the feature set compared to loading the original notion page..

..so if you are like me and want to share your content on notion without an extra step, this is the way to go

Links:
[gist.github.com/mayneyao/b9fef…](https://gist.github.com/mayneyao/b9fefc9625b76f70488e5d8c2a99315d)
[github.com/stephenou/frui…](https://github.com/stephenou/fruitionsite/blob/master/worker.js)
[github.com/xanthous-tech/…](https://github.com/xanthous-tech/aws-notion-site/) (Great CloudFormation template but you may have to tweak things especially if you are already hosting your website using Route53, Cloudfront, S3, etc)
