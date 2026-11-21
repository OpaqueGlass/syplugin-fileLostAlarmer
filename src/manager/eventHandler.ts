import { debugPush, getPluginInstance } from "siyuan-plugin-uni-helper/core";
import { runCheck } from "@/worker/checker";

/**
 * 事件处理器：只监听 sync-end 一次。
 * 旧版问题在于每次保存设置都会重新执行 eventBus.on("sync-end")，
 * 处理器叠加导致同一次同步触发多次检查与多次弹窗，这里用 bound 标志位防止重复绑定。
 */
export default class EventHandler {
    private bound = false;

    private readonly syncEndHandler = () => {
        debugPush("sync-end 触发，开始检查");
        runCheck(false);
    };

    bindHandler() {
        if (this.bound) {
            debugPush("sync-end 监听已绑定，跳过重复绑定");
            return;
        }
        getPluginInstance().eventBus.on("sync-end", this.syncEndHandler);
        this.bound = true;
        debugPush("sync-end 监听已绑定");
    }

    unbindHandler() {
        if (!this.bound) {
            return;
        }
        getPluginInstance().eventBus.off("sync-end", this.syncEndHandler);
        this.bound = false;
        debugPush("sync-end 监听已解绑");
    }
}
