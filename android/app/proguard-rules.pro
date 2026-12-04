# R8 保留 Codegen、JNI 与序列化模型
-keep class com.pocketinspect.specs.** { *; }
-keep class com.pocketinspect.modules.** { *; }
-keep class com.pocketinspect.jni.** { *; }
-keepclasseswithmembernames class * {
    native <methods>;
}
