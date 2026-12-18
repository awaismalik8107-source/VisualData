#pragma once

#include <algorithm>
#include <array>
#include <atomic>
#include <cmath>
#include <csignal>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <deque>
#include <exception>
#include <fstream>
#include <functional>
#include <iomanip>
#include <iostream>
#include <limits>
#include <list>
#include <map>
#include <memory>
#include <queue>
#include <set>
#include <sstream>
#include <stack>
#include <string>
#include <type_traits>
#include <unordered_map>
#include <unordered_set>
#include <utility>
#include <vector>

#ifdef _WIN32
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#endif

namespace ct {

inline std::string json_escape(const std::string& s) {
  std::string out;
  out.reserve(s.size() + 8);
  for (unsigned char c : s) {
    switch (c) {
      case '\"': out += "\\\""; break;
      case '\\': out += "\\\\"; break;
      case '\b': out += "\\b"; break;
      case '\f': out += "\\f"; break;
      case '\n': out += "\\n"; break;
      case '\r': out += "\\r"; break;
      case '\t': out += "\\t"; break;
      default:
        if (c < 0x20) {
          char buf[8];
          std::snprintf(buf, sizeof(buf), "\\u%04x", c);
          out += buf;
        } else {
          out.push_back(static_cast<char>(c));
        }
    }
  }
  return out;
}

inline std::string hex_addr(const void* p) {
  if (!p) return "0x0";
  char buf[32];
  std::snprintf(buf, sizeof(buf), "0x%llx",
                static_cast<unsigned long long>(reinterpret_cast<std::uintptr_t>(p)));
  return std::string(buf);
}

struct HeapRecord {
  std::string address;
  const void* rawPtr = nullptr;
  std::string type;
  std::size_t size = 0;
  bool freed = false;
  int allocatedAtLine = 0;
  int freedAtLine = 0;
  std::function<std::string()> serialize;
};

struct VarBinding {
  std::string name;
  std::string type;
  const void* addr = nullptr;
  bool isParam = false;
  std::function<std::string()> serialize;
};

struct FrameRecord {
  int id = 0;
  std::string functionName;
  int callLine = 0;
  int activeLine = 0;
  int depth = 0;
  std::vector<VarBinding> vars;
  std::string returnJson;
  bool hasReturn = false;
};

struct Stats {
  int steps = 0;
  int comparisons = 0;
  int assignments = 0;
  int swaps = 0;
  int functionCalls = 0;
  int currentDepth = 0;
  int maxDepth = 0;
  int heapAllocations = 0;
  int heapFrees = 0;
  std::size_t liveHeapBytes = 0;
  std::size_t peakHeapBytes = 0;
};

template <typename T, typename Enable = void>
struct Serializer;

template <typename T>
std::string to_traced_json(const T& val);

class CoutCaptureBuf : public std::streambuf {
 public:
  CoutCaptureBuf(std::streambuf* orig, std::string* buf) : orig_(orig), buf_(buf) {}

 protected:
  int overflow(int c) override {
    if (c != EOF) {
      char ch = static_cast<char>(c);
      buf_->push_back(ch);
      if (orig_) orig_->sputc(ch);
    }
    return c;
  }

  std::streamsize xsputn(const char* s, std::streamsize n) override {
    buf_->append(s, static_cast<std::size_t>(n));
    if (orig_) return orig_->sputn(s, n);
    return n;
  }

 private:
  std::streambuf* orig_;
  std::string* buf_;
};

class CinInterceptBuf : public std::streambuf {
 public:
  CinInterceptBuf(std::streambuf* orig, std::function<void()> onNeedInput, bool stopOnEof = false)
      : orig_(orig), onNeedInput_(std::move(onNeedInput)), stopOnEof_(stopOnEof) {}

 protected:
  int underflow() override {
    if (gptr() < egptr()) return traits_type::to_int_type(*gptr());
    if (!orig_) return traits_type::eof();
    if (stopOnEof_) {
      if (orig_->sgetc() == traits_type::eof()) {
        if (onNeedInput_) onNeedInput_();
        std::_Exit(0);
      }
    } else {
      if (onNeedInput_) onNeedInput_();
    }
    lineBuf_.clear();
    int ch = orig_->sbumpc();
    if (ch == traits_type::eof()) return traits_type::eof();
    lineBuf_.push_back(static_cast<char>(ch));
    while (ch != '\n') {
      ch = orig_->sbumpc();
      if (ch == traits_type::eof()) break;
      lineBuf_.push_back(static_cast<char>(ch));
    }
    setg(lineBuf_.data(), lineBuf_.data(), lineBuf_.data() + lineBuf_.size());
    return traits_type::to_int_type(*gptr());
  }

 private:
  std::streambuf* orig_;
  std::function<void()> onNeedInput_;
  bool stopOnEof_ = false;
  std::string lineBuf_;
};

class Runtime {
 public:
  static Runtime& instance() {
    static Runtime rt;
    return rt;
  }

  void init() {
    if (initialized_) return;
    initialized_ = true;
    const char* path = std::getenv("CODETRACE_TRACE_FILE");
    if (path && *path) {
      traceFile_.open(path, std::ios::out | std::ios::trunc);
    }
    const char* maxStepsEnv = std::getenv("CODETRACE_MAX_STEPS");
    if (maxStepsEnv && *maxStepsEnv) {
      int parsed = std::atoi(maxStepsEnv);
      if (parsed > 0) maxSteps_ = parsed;
    }
    origCout_ = std::cout.rdbuf();
    captureBuf_ = std::make_unique<CoutCaptureBuf>(origCout_, &stdoutAcc_);
    std::cout.rdbuf(captureBuf_.get());
    const char* interactiveEnv = std::getenv("CODETRACE_INTERACTIVE");
    const char* stopOnEofEnv = std::getenv("CODETRACE_INTERACTIVE_STOP_ON_EOF");
    bool isStopOnEof = stopOnEofEnv && std::strcmp(stopOnEofEnv, "1") == 0;
    if ((interactiveEnv && std::strcmp(interactiveEnv, "1") == 0) || isStopOnEof) {
      origCin_ = std::cin.rdbuf();
      cinBuf_ = std::make_unique<CinInterceptBuf>(origCin_, [this]() { emitWaitingInput(); }, isStopOnEof);
      std::cin.rdbuf(cinBuf_.get());
    }
    installCrashHandlers();
  }

  ~Runtime() {
    if (origCin_) {
      std::cin.rdbuf(origCin_);
    }
    if (origCout_) {
      std::cout.rdbuf(origCout_);
    }
    if (traceFile_.is_open()) {
      emitSummary();
      traceFile_.flush();
      traceFile_.close();
    }
  }

  void emitWaitingInput() {
    if (!traceFile_.is_open()) return;
    std::cout.flush();
    traceFile_ << "{\"record\":\"waiting_input\",\"line\":" << lastLine_
               << ",\"stdout\":\"" << json_escape(stdoutAcc_) << "\"}\n";
    traceFile_.flush();
  }

  bool isFreed(const void* ptr) const {
    if (!ptr) return false;
    auto it = freedSet_.find(ptr);
    return it != freedSet_.end();
  }

  bool isLiveHeap(const void* ptr) const {
    if (!ptr) return false;
    auto it = heapIndex_.find(ptr);
    if (it == heapIndex_.end()) return false;
    return !heap_[it->second].freed;
  }

  template <typename T>
  T* trackNew(T* ptr, const char* typeName, int line, std::size_t count = 1) {
    init();
    if (!ptr) return ptr;
    freedSet_.erase(ptr);
    HeapRecord rec;
    rec.address = hex_addr(ptr);
    rec.rawPtr = ptr;
    rec.type = typeName ? typeName : "unknown";
    rec.size = sizeof(T) * count;
    rec.freed = false;
    rec.allocatedAtLine = line;
    if (count == 1) {
      rec.serialize = [ptr]() -> std::string { return to_traced_json(*ptr); };
    } else {
      rec.serialize = [ptr, count, typeName]() -> std::string {
        std::ostringstream os;
        os << "{\"kind\":\"array\",\"type\":\"" << json_escape(std::string(typeName ? typeName : "T") + "[]")
           << "\",\"address\":\"" << hex_addr(ptr) << "\",\"elements\":[";
        std::size_t lim = std::min<std::size_t>(count, 64);
        for (std::size_t i = 0; i < lim; ++i) {
          if (i) os << ",";
          os << to_traced_json(ptr[i]);
        }
        os << "]}";
        return os.str();
      };
    }
    heapIndex_[ptr] = heap_.size();
    heap_.push_back(std::move(rec));
    stats_.heapAllocations++;
    stats_.liveHeapBytes += sizeof(T) * count;
    if (stats_.liveHeapBytes > stats_.peakHeapBytes) {
      stats_.peakHeapBytes = stats_.liveHeapBytes;
    }
    emitStep(line, "alloc", std::string("Allocated ") + (typeName ? typeName : "object") + " at " + hex_addr(ptr));
    return ptr;
  }

  template <typename T>
  void trackDelete(T* ptr, int line, bool isArray = false) {
    init();
    if (!ptr) return;
    auto it = heapIndex_.find(ptr);
    if (it != heapIndex_.end()) {
      auto& rec = heap_[it->second];
      if (!rec.freed) {
        rec.freed = true;
        rec.freedAtLine = line;
        stats_.heapFrees++;
        if (stats_.liveHeapBytes >= rec.size) {
          stats_.liveHeapBytes -= rec.size;
        } else {
          stats_.liveHeapBytes = 0;
        }
      }
    }
    freedSet_.insert(ptr);
    emitStep(line, "free", std::string("Freed memory at ") + hex_addr(ptr));
    if (isArray) {
      delete[] ptr;
    } else {
      delete ptr;
    }
  }

  int enterFunction(const char* name, int line) {
    init();
    lastLine_ = line;
    FrameRecord f;
    f.id = ++nextFrameId_;
    f.functionName = name ? name : "anonymous";
    f.callLine = line;
    f.activeLine = line;
    f.depth = static_cast<int>(stack_.size()) + 1;
    stack_.push_back(std::move(f));
    stats_.functionCalls++;
    stats_.currentDepth = static_cast<int>(stack_.size());
    if (stats_.currentDepth > stats_.maxDepth) {
      stats_.maxDepth = stats_.currentDepth;
    }
    if (stats_.currentDepth > 128) {
      emitRuntimeError("stack_overflow", "Maximum call stack depth (128) exceeded", line);
      std::_Exit(0);
    }
    emitStep(line, "call", std::string("Entered function ") + stack_.back().functionName + "()");
    return stack_.back().id;
  }

  void exitFunction(int frameId, int line) {
    if (stack_.empty()) return;
    while (!stack_.empty() && stack_.back().id != frameId) {
      stack_.pop_back();
    }
    if (!stack_.empty()) {
      std::string fn = stack_.back().functionName;
      if (line > 0) lastLine_ = line;
      stack_.pop_back();
      stats_.currentDepth = static_cast<int>(stack_.size());
    }
  }

  void registerUninit(const char* name, const char* typeName, const void* addr) {
    init();
    if (stack_.empty()) return;
    auto& vars = stack_.back().vars;
    for (auto& v : vars) {
      if (v.name == name) return;
    }
    VarBinding vb;
    vb.name = name;
    vb.type = typeName ? typeName : "auto";
    vb.addr = addr;
    vb.isParam = false;
    vb.serialize = [typeName]() -> std::string {
      return std::string("{\"kind\":\"unknown\",\"type\":\"") + json_escape(typeName ? typeName : "auto") +
             "\",\"value\":\"<uninitialized>\"}";
    };
    vars.push_back(std::move(vb));
  }

  template <typename T>
  void registerVar(const char* name, const char* typeName, const T& ref, bool isParam = false) {
    init();
    if (stack_.empty()) {
      registerGlobal(name, typeName, ref);
      return;
    }
    auto& vars = stack_.back().vars;
    for (auto& v : vars) {
      if (v.name == name) {
        v.addr = static_cast<const void*>(&ref);
        v.serialize = [&ref]() -> std::string { return to_traced_json(ref); };
        return;
      }
    }
    VarBinding vb;
    vb.name = name;
    vb.type = typeName ? typeName : "auto";
    vb.addr = static_cast<const void*>(&ref);
    vb.isParam = isParam;
    vb.serialize = [&ref]() -> std::string { return to_traced_json(ref); };
    vars.push_back(std::move(vb));
  }

  template <typename T>
  void registerGlobal(const char* name, const char* typeName, const T& ref) {
    init();
    for (auto& v : globals_) {
      if (v.name == name) return;
    }
    VarBinding vb;
    vb.name = name;
    vb.type = typeName ? typeName : "auto";
    vb.addr = static_cast<const void*>(&ref);
    vb.isParam = false;
    vb.serialize = [&ref]() -> std::string { return to_traced_json(ref); };
    globals_.push_back(std::move(vb));
  }

  template <typename T>
  T recordReturn(int line, T&& val) {
    if (!stack_.empty()) {
      stack_.back().activeLine = line;
      stack_.back().returnJson = to_traced_json(val);
      stack_.back().hasReturn = true;
    }
    emitStep(line, "return", "Returning value from " + currentFuncName() + "()");
    return std::forward<T>(val);
  }

  void recordVoidReturn(int line) {
    emitStep(line, "return", "Returning from " + currentFuncName() + "()");
  }

  void bumpCompare() { stats_.comparisons++; }
  void bumpAssign() { stats_.assignments++; }
  void bumpSwap() { stats_.swaps++; }

  void step(int line, const char* kind = "step", const char* detail = "") {
    init();
    lastLine_ = line;
    if (kind && std::strcmp(kind, "compare") == 0) stats_.comparisons++;
    if (kind && std::strcmp(kind, "assign") == 0) stats_.assignments++;
    if (kind && std::strcmp(kind, "swap") == 0) stats_.swaps++;
    emitStep(line, kind ? kind : "step", detail ? detail : "");
  }

  void emitRuntimeError(const std::string& errType, const std::string& message, int line) {
    if (!traceFile_.is_open()) return;
    traceFile_ << "{\"record\":\"runtime_error\",\"type\":\"" << json_escape(errType)
               << "\",\"message\":\"" << json_escape(message) << "\",\"line\":" << (line > 0 ? line : lastLine_)
               << ",\"functionName\":\"" << json_escape(currentFuncName()) << "\"}\n";
    traceFile_.flush();
  }

  int lastLine() const { return lastLine_; }

 private:
  Runtime() = default;

  std::string currentFuncName() const {
    return stack_.empty() ? "global" : stack_.back().functionName;
  }

  void emitStep(int line, const std::string& kind, const std::string& detail) {
    if (emitting_ || !traceFile_.is_open()) return;
    if (stats_.steps >= maxSteps_) {
      emitRuntimeError("trace_limit_reached",
                       "Trace paused after reaching the configured step limit (" + std::to_string(maxSteps_) + "). Increase Max Trace Steps in Settings or check loop termination.",
                       line);
      emitSummary();
      traceFile_.flush();
      std::_Exit(0);
    }
    emitting_ = true;
    lastLine_ = line;
    if (!stack_.empty()) {
      stack_.back().activeLine = line;
    }
    stats_.steps++;

    std::ostringstream os;
    os << "{\"record\":\"step\",\"index\":" << (stats_.steps - 1)
       << ",\"line\":" << line
       << ",\"functionName\":\"" << json_escape(currentFuncName()) << "\""
       << ",\"event\":{\"kind\":\"" << json_escape(kind) << "\",\"detail\":\"" << json_escape(detail) << "\"}"
       << ",\"stdout\":\"" << json_escape(stdoutAcc_) << "\""
       << ",\"callStack\":[";
    for (std::size_t i = 0; i < stack_.size(); ++i) {
      const auto& f = stack_[i];
      if (i) os << ",";
      os << "{\"id\":" << f.id
         << ",\"functionName\":\"" << json_escape(f.functionName) << "\""
         << ",\"callLine\":" << f.callLine
         << ",\"activeLine\":" << f.activeLine
         << ",\"depth\":" << f.depth
         << ",\"variables\":[";
      for (std::size_t j = 0; j < f.vars.size(); ++j) {
        const auto& v = f.vars[j];
        if (j) os << ",";
        os << "{\"name\":\"" << json_escape(v.name)
           << "\",\"type\":\"" << json_escape(v.type)
           << "\",\"address\":\"" << hex_addr(v.addr)
           << "\",\"isParam\":" << (v.isParam ? "true" : "false")
           << ",\"value\":" << safeSerialize(v.serialize) << "}";
      }
      os << "]";
      if (f.hasReturn) {
        os << ",\"returnValue\":" << f.returnJson;
      }
      os << "}";
    }
    os << "],\"globals\":[";
    for (std::size_t j = 0; j < globals_.size(); ++j) {
      const auto& v = globals_[j];
      if (j) os << ",";
      os << "{\"name\":\"" << json_escape(v.name)
         << "\",\"type\":\"" << json_escape(v.type)
         << "\",\"address\":\"" << hex_addr(v.addr)
         << "\",\"value\":" << safeSerialize(v.serialize) << "}";
    }
    os << "],\"heap\":[";
    std::size_t heapLimit = std::min<std::size_t>(heap_.size(), 128);
    for (std::size_t h = 0; h < heapLimit; ++h) {
      const auto& rec = heap_[h];
      if (h) os << ",";
      os << "{\"address\":\"" << rec.address
         << "\",\"type\":\"" << json_escape(rec.type)
         << "\",\"size\":" << rec.size
         << ",\"freed\":" << (rec.freed ? "true" : "false")
         << ",\"allocatedAtLine\":" << rec.allocatedAtLine;
      if (rec.freed) {
        os << ",\"freedAtLine\":" << rec.freedAtLine;
      } else if (rec.serialize) {
        os << ",\"value\":" << safeSerialize(rec.serialize);
      }
      os << "}";
    }
    os << "],\"stats\":{"
       << "\"steps\":" << stats_.steps
       << ",\"comparisons\":" << stats_.comparisons
       << ",\"assignments\":" << stats_.assignments
       << ",\"swaps\":" << stats_.swaps
       << ",\"functionCalls\":" << stats_.functionCalls
       << ",\"currentDepth\":" << stats_.currentDepth
       << ",\"maxDepth\":" << stats_.maxDepth
       << ",\"heapAllocations\":" << stats_.heapAllocations
       << ",\"heapFrees\":" << stats_.heapFrees
       << ",\"liveHeapBytes\":" << stats_.liveHeapBytes
       << ",\"peakHeapBytes\":" << stats_.peakHeapBytes
       << "}}\n";

    traceFile_ << os.str();
    traceFile_.flush();
    emitting_ = false;
  }

  void emitSummary() {
    if (!traceFile_.is_open()) return;
    traceFile_ << "{\"record\":\"summary\",\"leaks\":[";
    bool first = true;
    for (const auto& rec : heap_) {
      if (!rec.freed) {
        if (!first) traceFile_ << ",";
        first = false;
        traceFile_ << "{\"address\":\"" << rec.address
                   << "\",\"type\":\"" << json_escape(rec.type)
                   << "\",\"size\":" << rec.size
                   << ",\"allocatedAtLine\":" << rec.allocatedAtLine << "}";
      }
    }
    traceFile_ << "],\"stdout\":\"" << json_escape(stdoutAcc_) << "\"}\n";
  }

  std::string safeSerialize(const std::function<std::string()>& fn) {
    if (!fn) return "{\"kind\":\"unknown\",\"type\":\"unknown\",\"value\":null}";
    try {
      return fn();
    } catch (...) {
      return "{\"kind\":\"unknown\",\"type\":\"error\",\"value\":\"<unreadable>\"}";
    }
  }

  static void signalHandler(int sig) {
    auto& rt = Runtime::instance();
    if (sig == SIGSEGV) {
      rt.emitRuntimeError("null_dereference", "Segmentation fault (invalid or null pointer dereference)", rt.lastLine());
    } else if (sig == SIGFPE) {
      rt.emitRuntimeError("division_by_zero", "Floating-point or integer division by zero", rt.lastLine());
    } else if (sig == SIGABRT) {
      rt.emitRuntimeError("runtime_error", "Program aborted (assertion failure or uncaught exception)", rt.lastLine());
    } else {
      rt.emitRuntimeError("runtime_error", "Fatal signal received", rt.lastLine());
    }
    std::_Exit(128 + sig);
  }

#ifdef _WIN32
  static LONG WINAPI sehHandler(EXCEPTION_POINTERS* ep) {
    auto& rt = Runtime::instance();
    DWORD code = ep && ep->ExceptionRecord ? ep->ExceptionRecord->ExceptionCode : 0;
    if (code == EXCEPTION_ACCESS_VIOLATION) {
      rt.emitRuntimeError("null_dereference", "Access violation: dereferenced null or invalid pointer", rt.lastLine());
    } else if (code == EXCEPTION_INT_DIVIDE_BY_ZERO || code == EXCEPTION_FLT_DIVIDE_BY_ZERO) {
      rt.emitRuntimeError("division_by_zero", "Division by zero detected at runtime", rt.lastLine());
    } else if (code == EXCEPTION_STACK_OVERFLOW) {
      rt.emitRuntimeError("stack_overflow", "Stack overflow (likely unbounded recursion)", rt.lastLine());
    } else {
      rt.emitRuntimeError("runtime_error", "Unhandled Windows runtime exception", rt.lastLine());
    }
    std::_Exit(1);
    return EXCEPTION_EXECUTE_HANDLER;
  }
#endif

  void installCrashHandlers() {
    std::signal(SIGSEGV, signalHandler);
    std::signal(SIGFPE, signalHandler);
    std::signal(SIGABRT, signalHandler);
#ifdef _WIN32
    SetUnhandledExceptionFilter(sehHandler);
#endif
  }

  bool initialized_ = false;
  bool emitting_ = false;
  int maxSteps_ = 1500;
  int nextFrameId_ = 0;
  int lastLine_ = 1;
  std::ofstream traceFile_;
  std::streambuf* origCout_ = nullptr;
  std::unique_ptr<CoutCaptureBuf> captureBuf_;
  std::streambuf* origCin_ = nullptr;
  std::unique_ptr<CinInterceptBuf> cinBuf_;
  std::string stdoutAcc_;
  std::vector<FrameRecord> stack_;
  std::vector<VarBinding> globals_;
  std::vector<HeapRecord> heap_;
  std::unordered_map<const void*, std::size_t> heapIndex_;
  std::unordered_set<const void*> freedSet_;
  Stats stats_;
};

class FrameScope {
 public:
  FrameScope(const char* fn, int line) : id_(Runtime::instance().enterFunction(fn, line)), line_(line) {}
  ~FrameScope() { Runtime::instance().exitFunction(id_, line_); }

 private:
  int id_;
  int line_;
};

// ---------------- Serializers ----------------

template <typename T>
struct Serializer<T, std::enable_if_t<std::is_arithmetic_v<T> && !std::is_same_v<T, bool> && !std::is_same_v<T, char>>> {
  static std::string serialize(const T& v) {
    std::ostringstream os;
    os << "{\"kind\":\"primitive\",\"type\":\""
       << (std::is_floating_point_v<T> ? "double" : "int")
       << "\",\"value\":";
    if constexpr (std::is_floating_point_v<T>) {
      if (std::isnan(v) || std::isinf(v)) os << "null";
      else os << v;
    } else {
      os << v;
    }
    os << "}";
    return os.str();
  }
};

template <>
struct Serializer<bool, void> {
  static std::string serialize(const bool& v) {
    return std::string("{\"kind\":\"primitive\",\"type\":\"bool\",\"value\":") + (v ? "true" : "false") + "}";
  }
};

template <>
struct Serializer<char, void> {
  static std::string serialize(const char& v) {
    std::string s(1, v);
    return "{\"kind\":\"primitive\",\"type\":\"char\",\"value\":\"" + json_escape(s) + "\"}";
  }
};

template <>
struct Serializer<std::string, void> {
  static std::string serialize(const std::string& v) {
    return "{\"kind\":\"string\",\"type\":\"std::string\",\"value\":\"" + json_escape(v) + "\"}";
  }
};

template <typename T>
struct Serializer<T*, void> {
  static std::string serialize(T* const& p) {
    bool dangling = Runtime::instance().isFreed(static_cast<const void*>(p));
    std::ostringstream os;
    os << "{\"kind\":\"pointer\",\"type\":\"ptr\",\"address\":\"" << hex_addr(&p)
       << "\",\"pointsTo\":" << (p ? ("\"" + hex_addr(p) + "\"") : "null")
       << ",\"dangling\":" << (dangling ? "true" : "false")
       << ",\"value\":" << (p ? ("\"" + hex_addr(p) + "\"") : "null") << "}";
    return os.str();
  }
};

template <typename T, std::size_t N>
struct Serializer<T[N], void> {
  static std::string serialize(const T (&arr)[N]) {
    std::ostringstream os;
    os << "{\"kind\":\"array\",\"type\":\"array[" << N << "]\",\"elements\":[";
    std::size_t lim = std::min<std::size_t>(N, 64);
    for (std::size_t i = 0; i < lim; ++i) {
      if (i) os << ",";
      os << to_traced_json(arr[i]);
    }
    os << "]}";
    return os.str();
  }
};

template <typename T, std::size_t N>
struct Serializer<std::array<T, N>, void> {
  static std::string serialize(const std::array<T, N>& arr) {
    std::ostringstream os;
    os << "{\"kind\":\"array\",\"type\":\"std::array\",\"elements\":[";
    std::size_t lim = std::min<std::size_t>(N, 64);
    for (std::size_t i = 0; i < lim; ++i) {
      if (i) os << ",";
      os << to_traced_json(arr[i]);
    }
    os << "]}";
    return os.str();
  }
};

template <typename T>
struct Serializer<std::vector<T>, void> {
  static std::string serialize(const std::vector<T>& vec) {
    std::ostringstream os;
    os << "{\"kind\":\"array\",\"type\":\"std::vector\",\"containerKind\":\"vector\",\"elements\":[";
    std::size_t lim = std::min<std::size_t>(vec.size(), 64);
    for (std::size_t i = 0; i < lim; ++i) {
      if (i) os << ",";
      os << to_traced_json(vec[i]);
    }
    os << "]}";
    return os.str();
  }
};

template <typename T>
struct Serializer<std::vector<std::vector<T>>, void> {
  static std::string serialize(const std::vector<std::vector<T>>& mat) {
    std::ostringstream os;
    os << "{\"kind\":\"matrix\",\"type\":\"std::vector<std::vector>\",\"elements\":[";
    std::size_t rlim = std::min<std::size_t>(mat.size(), 32);
    for (std::size_t r = 0; r < rlim; ++r) {
      if (r) os << ",";
      os << to_traced_json(mat[r]);
    }
    os << "]}";
    return os.str();
  }
};

template <typename T>
struct Serializer<std::stack<T>, void> {
  static std::string serialize(const std::stack<T>& st) {
    std::stack<T> copy = st;
    std::vector<T> items;
    while (!copy.empty() && items.size() < 48) {
      items.push_back(copy.top());
      copy.pop();
    }
    std::reverse(items.begin(), items.end());
    std::ostringstream os;
    os << "{\"kind\":\"container\",\"type\":\"std::stack\",\"containerKind\":\"stack\",\"elements\":[";
    for (std::size_t i = 0; i < items.size(); ++i) {
      if (i) os << ",";
      os << to_traced_json(items[i]);
    }
    os << "]}";
    return os.str();
  }
};

template <typename T>
struct Serializer<std::queue<T>, void> {
  static std::string serialize(const std::queue<T>& q) {
    std::queue<T> copy = q;
    std::ostringstream os;
    os << "{\"kind\":\"container\",\"type\":\"std::queue\",\"containerKind\":\"queue\",\"elements\":[";
    std::size_t idx = 0;
    while (!copy.empty() && idx < 48) {
      if (idx++) os << ",";
      os << to_traced_json(copy.front());
      copy.pop();
    }
    os << "]}";
    return os.str();
  }
};

template <typename T, typename C, typename Cmp>
struct Serializer<std::priority_queue<T, C, Cmp>, void> {
  static std::string serialize(const std::priority_queue<T, C, Cmp>& pq) {
    auto copy = pq;
    std::ostringstream os;
    os << "{\"kind\":\"container\",\"type\":\"std::priority_queue\",\"containerKind\":\"priority_queue\",\"elements\":[";
    std::size_t idx = 0;
    while (!copy.empty() && idx < 48) {
      if (idx++) os << ",";
      os << to_traced_json(copy.top());
      copy.pop();
    }
    os << "]}";
    return os.str();
  }
};

template <typename T>
struct Serializer<std::list<T>, void> {
  static std::string serialize(const std::list<T>& lst) {
    std::ostringstream os;
    os << "{\"kind\":\"container\",\"type\":\"std::list\",\"containerKind\":\"list\",\"elements\":[";
    std::size_t idx = 0;
    for (const auto& item : lst) {
      if (idx >= 48) break;
      if (idx++) os << ",";
      os << to_traced_json(item);
    }
    os << "]}";
    return os.str();
  }
};

template <typename T>
struct Serializer<std::deque<T>, void> {
  static std::string serialize(const std::deque<T>& dq) {
    std::ostringstream os;
    os << "{\"kind\":\"container\",\"type\":\"std::deque\",\"containerKind\":\"queue\",\"elements\":[";
    std::size_t lim = std::min<std::size_t>(dq.size(), 48);
    for (std::size_t i = 0; i < lim; ++i) {
      if (i) os << ",";
      os << to_traced_json(dq[i]);
    }
    os << "]}";
    return os.str();
  }
};

template <typename T>
struct Serializer<std::set<T>, void> {
  static std::string serialize(const std::set<T>& s) {
    std::ostringstream os;
    os << "{\"kind\":\"container\",\"type\":\"std::set\",\"containerKind\":\"set\",\"elements\":[";
    std::size_t idx = 0;
    for (const auto& item : s) {
      if (idx >= 48) break;
      if (idx++) os << ",";
      os << to_traced_json(item);
    }
    os << "]}";
    return os.str();
  }
};

template <typename T>
struct Serializer<std::unordered_set<T>, void> {
  static std::string serialize(const std::unordered_set<T>& s) {
    std::ostringstream os;
    os << "{\"kind\":\"container\",\"type\":\"std::unordered_set\",\"containerKind\":\"set\",\"elements\":[";
    std::size_t idx = 0;
    for (const auto& item : s) {
      if (idx >= 48) break;
      if (idx++) os << ",";
      os << to_traced_json(item);
    }
    os << "]}";
    return os.str();
  }
};

template <typename A, typename B>
struct Serializer<std::pair<A, B>, void> {
  static std::string serialize(const std::pair<A, B>& p) {
    std::ostringstream os;
    os << "{\"kind\":\"struct\",\"type\":\"std::pair\",\"containerKind\":\"pair\",\"fields\":{"
       << "\"first\":" << to_traced_json(p.first) << ","
       << "\"second\":" << to_traced_json(p.second) << "}}";
    return os.str();
  }
};

template <typename K, typename V>
struct Serializer<std::map<K, V>, void> {
  static std::string serialize(const std::map<K, V>& m) {
    std::ostringstream os;
    os << "{\"kind\":\"container\",\"type\":\"std::map\",\"containerKind\":\"map\",\"elements\":[";
    std::size_t idx = 0;
    for (const auto& kv : m) {
      if (idx >= 48) break;
      if (idx++) os << ",";
      os << to_traced_json(kv);
    }
    os << "]}";
    return os.str();
  }
};

template <typename K, typename V>
struct Serializer<std::unordered_map<K, V>, void> {
  static std::string serialize(const std::unordered_map<K, V>& m) {
    std::ostringstream os;
    os << "{\"kind\":\"container\",\"type\":\"std::unordered_map\",\"containerKind\":\"map\",\"elements\":[";
    std::size_t idx = 0;
    for (const auto& kv : m) {
      if (idx >= 48) break;
      if (idx++) os << ",";
      os << to_traced_json(kv);
    }
    os << "]}";
    return os.str();
  }
};

template <typename T, typename Enable>
struct Serializer {
  static std::string serialize(const T&) {
    return "{\"kind\":\"unknown\",\"type\":\"object\",\"value\":\"<object>\"}";
  }
};

template <typename T>
std::string to_traced_json(const T& val) {
  return Serializer<std::remove_cv_t<std::remove_reference_t<T>>>::serialize(val);
}

}  // namespace ct

#define CT_FUNC(name, line) ::ct::FrameScope _ct_scope_##__LINE__(name, line)
#define CT_PARAM(var, typeStr) ::ct::Runtime::instance().registerVar(#var, typeStr, var, true)
#define CT_VAR(var, typeStr) ::ct::Runtime::instance().registerVar(#var, typeStr, var, false)
#define CT_UNINIT(var, typeStr) ::ct::Runtime::instance().registerUninit(#var, typeStr, static_cast<const void*>(&var))
#define CT_MEMBER(var, typeStr) ::ct::Runtime::instance().registerVar(#var, typeStr, this->var, false)
#define CT_WAIT_INPUT() ::ct::Runtime::instance().emitWaitingInput()
#define CT_STEP(line, kind, detail) ::ct::Runtime::instance().step(line, kind, detail)
#define CT_RET(line, expr) return ::ct::Runtime::instance().recordReturn(line, (expr))
#define CT_RET_VOID(line) do { ::ct::Runtime::instance().recordVoidReturn(line); return; } while (0)
#define CT_NEW(typeName, line, expr) ::ct::Runtime::instance().trackNew((expr), typeName, line)
#define CT_NEW_ARR(typeName, line, countExpr, expr) ::ct::Runtime::instance().trackNew((expr), typeName, line, (countExpr))
#define CT_DELETE(line, expr) ::ct::Runtime::instance().trackDelete((expr), line, false)
#define CT_DELETE_ARR(line, expr) ::ct::Runtime::instance().trackDelete((expr), line, true)
