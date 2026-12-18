import { Plugin, showMessage } from "siyuan";
import "@/index.scss";

import { isMobile } from "siyuan-plugin-uni-helper/api";
import { debugPush, errorPush, lang, logPush, registerPlugin, showPluginMessage } from "siyuan-plugin-uni-helper/core";
import { openSetting } from "siyuan-plugin-uni-helper/settings";
import { initSettingProperty, loadSettings } from '@/manager/settingManager';
import EventHandler from "./manager/eventHandler";
import { CONSTANTS } from "./constants";
import { runCheck } from "@/worker/checker";

/** 顶栏立即检查按钮的图标（沿用旧版 iconPackageCheck） */
const CHECK_ICON = `<symbol id="iconPackageCheck" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m16 16 2 2 4-4"/><path d="M21 10V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l2-1.14"/><path d="m7.5 4.27 9 5.15"/><polyline points="3.29 7 12 12 20.71 7"/><line x1="12" x2="12" y1="22" y2="12"/></symbol>`;

export default class FileLostAlarmerPlugin extends Plugin {
    private myEventHandler: EventHandler;

    async onload() {
        // 注册必须先于任何日志/语言调用，否则首条日志拿不到插件短名与调试等级
        registerPlugin(this, {
            shortName: CONSTANTS.PLUGIN_SHORT_NAME,
            fullName: CONSTANTS.PLUGIN_FULL_NAME,
            styleIdPrefix: `og_${CONSTANTS.PLUGIN_SHORT_NAME}`,
            traceOnError: true,
        });
        logPush("FileLostAlarmerPlugin 载入");
        initSettingProperty();

        this.myEventHandler = new EventHandler();
        this.addIcons(CHECK_ICON);
        const checkButton = this.addTopBar({
            icon: "iconPackageCheck",
            title: this.i18n["check_file_lost_btn"] ?? "立即检查最近快照情况",
            position: "right",
            callback: () => {
                // 手动点击跳过去重，直接展示本次检查结果；toast 与忙碌态仅手动触发时给
                runCheck(true, {
                    onStart: () => {
                        showMessage(lang("alert_checking"));
                        checkButton.setAttribute("aria-busy", "true");
                        checkButton.style.pointerEvents = "none";
                        checkButton.style.opacity = "0.5";
                    },
                    onFinish: () => {
                        checkButton.removeAttribute("aria-busy");
                        checkButton.style.pointerEvents = "";
                        checkButton.style.opacity = "";
                    },
                });
            },
        });
    }

    onLayoutReady(): void {
        loadSettings().then(() => {
            this.myEventHandler.bindHandler();
            // 完全手动同步模式不在启动时自动检查，沿用旧版行为
            if (window.top?.siyuan?.config?.sync?.mode != 3) {
                setTimeout(() => runCheck(false), 5000);
            }
        }).catch((e) => {
            showPluginMessage("载入设置项失败 " + this.name);
            errorPush(e);
        });
    }

    onunload(): void {
        this.myEventHandler.unbindHandler();
        debugPush("插件卸载完成");
    }

    openSetting() {
        openSetting({
            width: isMobile() ? "92vw" : "1040px",
            height: isMobile() ? "50vw" : "80vh",
        });
    }
}
