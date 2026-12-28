---
name: do-not-come-back-together
description: 同时失败的请求等一样久就会同时回来，给等待时间掺一点随机把它们错开（jitter）
tags: [card, 后端]
updated: 2026-12-25
source: MDTool 示例
set: 让请求经得起失败
order: 4
by: Marc Brooker
link: https://aws.amazon.com/builders-library/timeouts-retries-and-backoff-with-jitter/
---

# 别让所有人在同一秒回来重试

![九个人同时挤到门口，全堵住；都等一分钟再来，又同时堵住；各自随便等一会儿，就一个接一个进去了](../../assets/do-not-come-back-together/film.mp4)

一批请求同时失败，等的时间又一模一样，下一次还是会同时撞上来。给每个人等的时间掺一点随机，到的时间错开了，一个接一个就都进去了。

---

**可以这样对 AI 说**

> 给 backoff 加 jitter：每次实际等待的时间取 0 到本次退避时间之间的随机值。

**怎么看出做对了**：同时起 20 个客户端去调一个一直失败的服务，把每次重试的时间打出来。同一轮重试的时间各不相同，不会挤在同一个毫秒附近。要是每一轮都挤成一堆，随机就没加上。

**定时任务也一样**：都定在整点跑，就会挤成一个尖峰。Amazon 给定时任务加随机时，让同一台机器每次算出同一个数，这样出了问题有规律可查。

这个做法叫 jitter（抖动）。画面里的九个人是示意。
