"""Training with Stable-Baselines3: PPO or SAC with the spec's network, on normalised observations
and rewards. Gives the trained policy as plain arrays for export (policy.py)."""

from __future__ import annotations

from typing import Any

import numpy as np
from stable_baselines3 import PPO, SAC
from stable_baselines3.common.callbacks import BaseCallback
from stable_baselines3.common.vec_env import VecNormalize

from ..env import LinkageVecEnv
from ..policy import PolicyParts
from ..spec import TrainingSpec


class Sb3Trainer:
    """A Stable-Baselines3 model of the spec's algorithm and network, on a vectorised environment."""

    def __init__(self, spec: TrainingSpec, env: LinkageVecEnv) -> None:
        import torch

        self.spec, self.env = spec, env
        settings = dict(spec.settings)
        gamma = float(settings.get("gamma", 0.99))
        self.vec = VecNormalize(env, norm_obs=True, norm_reward=True, gamma=gamma, clip_obs=10.0)
        act = torch.nn.Tanh if spec.activation == "tanh" else torch.nn.ReLU
        kwargs: dict[str, Any] = {"policy_kwargs": {"net_arch": list(spec.layers), "activation_fn": act}, "seed": spec.seed, "device": "cpu", "verbose": 0, **settings}
        self.model = (PPO if spec.algorithm == "ppo" else SAC)("MlpPolicy", self.vec, **kwargs)

    def train(self, steps: int, callback: BaseCallback | None = None) -> None:
        self.model.learn(total_timesteps=steps, callback=callback, reset_num_timesteps=False, progress_bar=False)

    def act(self, obs: np.ndarray) -> np.ndarray:
        """Deterministic actions in [−1, 1] for raw observations (normalised as in training)."""
        a, _ = self.model.predict(self.vec.normalize_obs(np.asarray(obs, dtype=np.float32)), deterministic=True)
        return np.asarray(a)

    def losses(self) -> dict[str, float]:
        """The last update's losses and statistics, as SB3 logged them (train/…)."""
        return {k.split("/", 1)[1]: float(v) for k, v in self.model.logger.name_to_value.items() if k.startswith("train/")}

    def parts(self) -> PolicyParts:
        """The deterministic policy as arrays: PPO's mean action clipped to [−1, 1], or SAC's tanh-squashed mean."""
        import torch

        pol = self.model.policy
        if self.spec.algorithm == "ppo":
            hidden_mod, out_mod, squash = pol.mlp_extractor.policy_net, pol.action_net, "clip"
        else:
            hidden_mod, out_mod, squash = pol.actor.latent_pi, pol.actor.mu, "tanh"
        hidden = [(m.weight.detach().cpu().numpy().astype(np.float64), m.bias.detach().cpu().numpy().astype(np.float64)) for m in hidden_mod if isinstance(m, torch.nn.Linear)]
        out = (out_mod.weight.detach().cpu().numpy().astype(np.float64), out_mod.bias.detach().cpu().numpy().astype(np.float64))
        rms = self.vec.obs_rms
        return PolicyParts(np.asarray(rms.mean, dtype=np.float64), np.asarray(rms.var, dtype=np.float64), float(self.vec.clip_obs), float(self.vec.epsilon), hidden, self.spec.activation, out, squash, self.env.low.copy(), self.env.high.copy())
