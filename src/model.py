"""Modèles : transfer learning depuis ImageNet (R9 : plusieurs architectures)."""
import torch.nn as nn
from torchvision import models

ARCHS = ["resnet50", "efficientnet_b0", "densenet121"]


def build_model(arch, num_classes, pretrained=True):
    if arch == "resnet50":
        m = models.resnet50(weights="IMAGENET1K_V2" if pretrained else None)
        m.fc = nn.Linear(m.fc.in_features, num_classes)
    elif arch == "efficientnet_b0":
        m = models.efficientnet_b0(weights="IMAGENET1K_V1" if pretrained else None)
        m.classifier[1] = nn.Linear(m.classifier[1].in_features, num_classes)
    elif arch == "densenet121":
        m = models.densenet121(weights="IMAGENET1K_V1" if pretrained else None)
        m.classifier = nn.Linear(m.classifier.in_features, num_classes)
    else:
        raise ValueError(f"Architecture inconnue : {arch}")
    return m


def target_layer(model, arch):
    """Dernière couche convolutive, utilisée par Grad-CAM."""
    if arch == "resnet50":
        return model.layer4[-1]
    return model.features[-1] if arch == "efficientnet_b0" else model.features
